"""Cheap, account-bound validators for display GETs, not operational decisions."""
import hashlib
import json
from collections import defaultdict
from contextlib import closing
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from fastapi.responses import JSONResponse, Response


def install_display_versions(conn):
    # Existing databases need no scan/backfill. An absent revision is the baseline;
    # even a delete of a pre-upgrade row creates a new revision in the same commit.
    conn.execute('''CREATE TABLE IF NOT EXISTS display_versions(
        scope TEXT, tenant TEXT, brand TEXT, name TEXT, revision TEXT NOT NULL,
        PRIMARY KEY(scope,tenant,brand,name)) WITHOUT ROWID''')
    for event, row in [('INSERT', 'NEW'), ('UPDATE OF value', 'NEW'), ('DELETE', 'OLD')]:
        condition = ''
        if event.startswith('UPDATE'):
            # Only existence of the mentions checkpoint matters. The worker updates
            # its timestamp even if no new annotations have been collected.
            condition = "AND NEW.key NOT IN ('mirror:mentions-range','rotation:v1') AND NEW.value IS NOT OLD.value"
        conn.execute(f'''CREATE TRIGGER IF NOT EXISTS display_v1_{event.split()[0]}
            AFTER {event} ON unicorn_state
            WHEN {row}.key NOT IN ('mirror:status','browser-cache-namespace')
              AND {row}.key NOT LIKE 'cache:%' AND {row}.key NOT LIKE 'rotation-sentiment:%' {condition}
            BEGIN
              INSERT INTO display_versions VALUES (
                {row}.scope, {row}.tenant, {row}.brand,
                CASE WHEN {row}.key LIKE 'report:%' THEN 'reports'
                     WHEN {row}.key LIKE 'rotation-ranks:%' THEN 'ranks'
                     WHEN {row}.key LIKE 'rotation-evidence:%' THEN 'evidence'
                     ELSE {row}.key END, hex(randomblob(16)))
              ON CONFLICT(scope,tenant,brand,name) DO UPDATE SET revision=excluded.revision;
            END''')


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


def save_rotation_versions(conn, scope, tenant, state):
    # The shared rotation document also contains last_tick, polling times, costs
    # and reservations. Analytics depend only on each brand's question mapping.
    mappings = defaultdict(list)
    for key, fields in [('questions', ('id', 'question', 'topic_type', 'group')),
                        ('jobs', ('id', 'platforms', 'day', 'upstream_id', 'question_id', 'question', 'topic_type', 'group'))]:
        for row in state.get(key, []):
            if row.get('brand_id'):
                mappings[row['brand_id']].append([row.get(field) for field in fields])
    # Mark the first indexing of a legacy document, even if its last brand was removed.
    mappings[''] = []
    old = dict(conn.execute("SELECT brand,revision FROM display_versions WHERE scope=? AND tenant=? AND name='mapping'",
                            (scope, tenant)))
    for brand, rows in mappings.items():
        revision = digest(rows)
        if old.pop(brand, None) != revision:
            conn.execute("INSERT OR REPLACE INTO display_versions VALUES(?,?,?,'mapping',?)",
                         (scope, tenant, brand, revision))
    for brand in old:
        conn.execute("DELETE FROM display_versions WHERE scope=? AND tenant=? AND brand=? AND name='mapping'",
                     (scope, tenant, brand))


def today():
    return datetime.now(timezone(timedelta(hours=8))).date()


def dependencies(resource, query, days):
    """Names of compact revision rows, plus the relevant local day partitions."""
    keys = {
        'workspaces': {'mirror:brands'}, 'brands': {'mirror:brands'}, 'platforms': {'mirror:platforms'},
        'topics': {'mirror:topics', 'question-texts'}, 'sources': {'sources', 'source-candidates'},
        'meta': {'meta'}, 'reports': {'reports'}, 'owned-domains': {'owned-domains'},
        'sentiment-mentions': {'mirror:mentions', 'mapping'}, 'replays': {'evidence', 'mapping', 'sources', 'owned-domains'},
        'question-citations': {'mapping', 'evidence'}, 'data': {'mapping'},
    }[resource]
    partitions = []
    if resource in ('topics', 'replays'):
        start = end = (query.get('date') if resource == 'replays' else None) or today().isoformat()
        partitions.append('replay:')
    elif resource in ('data', 'sentiment-mentions', 'question-citations'):
        current = today()
        end = query.get('to') or current.isoformat()
        start = query.get('from') or (current - timedelta(days=days-1)).isoformat()
        view = query.get('view', 'dashboard')
        if resource == 'question-citations' or resource == 'data' and view != 'sentiment':
            keys.add('evidence')
            partitions.append('replay:')
        if resource == 'data':
            keys.add('mirror:history')
            if view in ('dashboard', 'visibility'):
                keys.add('ranks')
            if view in ('dashboard', 'sentiment'):
                keys.update(('mirror:mentions', 'mirror:mentions-range'))
                partitions.append('mirror:sentiment:')
            if view == 'citations':
                keys.update(('sources', 'owned-domains'))
                partitions.append('mirror:citations:')
    else:
        start = end = ''
    return keys, partitions, start, end


def read_version(u, tenant, brand, resource, query, days):
    keys, partitions, start, end = dependencies(resource, query, days)
    scope = u.scope
    version = [start, end]
    synced_at = None
    with closing(u.connect()) as conn:
        conn.execute('BEGIN')
        def revisions(owner, names):
            slots = ','.join('?' for _ in names)
            return conn.execute(f'''SELECT name,revision FROM display_versions
                WHERE scope=? AND tenant=? AND brand=? AND name IN ({slots}) ORDER BY name''',
                (scope, tenant, owner, *names)).fetchall()

        version.append(revisions(brand, keys))
        if 'mapping' in keys:
            version.append(revisions('', ['rotation:v1', 'mapping']))
        for prefix in partitions:
            version.append(conn.execute('''SELECT name,revision FROM display_versions
                WHERE scope=? AND tenant=? AND brand=? AND name BETWEEN ? AND ? ORDER BY name''',
                (scope, tenant, brand, prefix+start, prefix+end)).fetchall())
        if resource == 'workspaces':
            version.append(conn.execute('''SELECT brand FROM brand_workspaces
                WHERE scope=? AND tenant=? AND archived=1 ORDER BY brand''', (scope, tenant)).fetchall())
        # Visibility includes qualified rounds only when answer evidence exists.
        # Both existence probes use the primary key and include pre-versioned rows.
        qualification = resource == 'data' and query.get('view', 'dashboard') in ('visibility', 'dashboard')
        if qualification:
            qualification = any(conn.execute(
                'SELECT 1 FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key BETWEEN ? AND ? LIMIT 1',
                (scope, tenant, brand, lower, upper)).fetchone()
                for lower, upper in [('replay:'+start, 'replay:'+end), ('rotation-evidence:', 'rotation-evidence;')])
            if qualification:
                version.append(revisions(brand, ['sources']))
        if qualification or resource in ('sources','replays') or resource == 'data' and query.get('view') == 'citations':
            version.append(conn.execute('''SELECT version,archived FROM brand_workspaces
                    WHERE scope=? AND tenant=? AND brand=?''', (scope, tenant, brand)).fetchone())
        if resource == 'data':
            if query.get('view') == 'competitors':
                version.append(revisions('', ['mirror:brands']))
            status = conn.execute("SELECT value FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key='mirror:status'",
                                  (scope, tenant, brand)).fetchone()
            status = json.loads(status[0]) if status else {}
            version.append(status.get('error') or '')
            synced_at = status.get('synced_at')
    return version, synced_at


def display_read(u, request, tenant, brand, load, *, days=7, media=None):
    """Called only after FastAPI validation and identity/brand ownership checks."""
    namespace = u.mirror.namespace(tenant)
    scope = u.scope
    path, query = request.url.path, request.query_params
    resource = path.rsplit('/', 1)[-1]
    # Media is a small provider page with its own 5-minute TTL, not a mirror.
    # Validate only the public fields, after checking that TTL on the server.
    version, synced_at = (media, None) if media is not None else read_version(u, tenant, brand, resource, query, days)
    tag = digest(['geo-v2', namespace, tenant, path, sorted(query.multi_items()), version])
    headers = {'Cache-Control': 'no-store', 'X-Geo-Cache-Namespace': namespace, 'ETag': f'W/"geo-{tag}"'}
    if synced_at:
        headers['X-Geo-Synced-At'] = synced_at
    if request.headers.get('if-none-match') == headers['ETag']:
        return Response(status_code=304, headers=headers)
    # Always stamp the version sampled BEFORE loading, never a newer revision
    # that might have committed while the bundle was being assembled.
    payload = load()
    u.reload_config()
    if scope != u.scope:
        raise HTTPException(409, '数据连接已切换，请重新加载')
    return JSONResponse(payload, headers=headers)
