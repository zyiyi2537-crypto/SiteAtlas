"""Compact, rebuildable summaries for the frozen report archive."""
import json
import time
from contextlib import closing


def install_report_index(conn):
    conn.execute('''CREATE TABLE IF NOT EXISTS report_summaries(
        scope TEXT NOT NULL, tenant TEXT NOT NULL, brand TEXT NOT NULL, report_id TEXT NOT NULL,
        created_at TEXT NOT NULL, report_type TEXT NOT NULL DEFAULT '', period_from TEXT NOT NULL DEFAULT '',
        period_to TEXT NOT NULL DEFAULT '', value TEXT NOT NULL, updated REAL NOT NULL,
        PRIMARY KEY(scope,tenant,brand,report_id)) WITHOUT ROWID''')
    conn.execute('''CREATE INDEX IF NOT EXISTS idx_report_summaries_page
        ON report_summaries(scope,tenant,brand,created_at DESC,report_id)''')
    conn.execute('''CREATE INDEX IF NOT EXISTS idx_report_summaries_type_page
        ON report_summaries(scope,tenant,brand,report_type,created_at DESC,report_id)''')
    conn.execute('''CREATE TABLE IF NOT EXISTS report_index_state(
        scope TEXT NOT NULL,tenant TEXT NOT NULL,brand TEXT NOT NULL,complete INTEGER NOT NULL DEFAULT 0,
        updated REAL NOT NULL,PRIMARY KEY(scope,tenant,brand)) WITHOUT ROWID''')
    conn.execute('''CREATE TRIGGER IF NOT EXISTS report_index_delete AFTER DELETE ON unicorn_state
        WHEN OLD.key LIKE 'report:%' BEGIN
          DELETE FROM report_summaries WHERE scope=OLD.scope AND tenant=OLD.tenant
            AND brand=OLD.brand AND report_id=substr(OLD.key,8);
        END''')


def save_report_summary(conn, scope, tenant, brand, key, value, updated):
    if not key.startswith('report:') or len(key) <= 7 or not isinstance(value, dict):
        return
    from .reports import report_metadata
    report_id = key[7:]
    metadata = report_metadata(value)
    # The state key is the identifier accepted by the detail API and delete
    # trigger. Keep the list summary canonical even for malformed legacy rows.
    metadata['id'] = report_id
    period = value.get('period') if isinstance(value.get('period'), dict) else {}
    conn.execute('''INSERT INTO report_summaries VALUES(?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(scope,tenant,brand,report_id) DO UPDATE SET
          created_at=excluded.created_at,report_type=excluded.report_type,
          period_from=excluded.period_from,period_to=excluded.period_to,
          value=excluded.value,updated=excluded.updated''',
        (scope, tenant, brand, report_id, str(value.get('created_at') or ''),
         str(value.get('report_type') or ''), str(period.get('from') or ''),
         str(period.get('to') or ''), json.dumps(metadata, ensure_ascii=False), updated))


def ensure_report_index(upstream, tenant, brand):
    """Backfill old frozen reports once, then serve only compact summary rows."""
    scope = upstream.scope
    with closing(upstream.connect()) as conn, conn:
        conn.execute('BEGIN IMMEDIATE')
        state = conn.execute('SELECT complete FROM report_index_state WHERE scope=? AND tenant=? AND brand=?',
                             (scope, tenant, brand)).fetchone()
        if state and state[0]:
            return
        rows = conn.execute("""SELECT key,value,updated FROM unicorn_state
            WHERE scope=? AND tenant=? AND brand=? AND key LIKE 'report:%'""",
            (scope, tenant, brand)).fetchall()
        for key, raw, updated in rows:
            try:
                value = json.loads(raw)
            except (TypeError, ValueError):
                continue
            save_report_summary(conn, scope, tenant, brand, key, value, updated)
        conn.execute('''INSERT INTO report_index_state VALUES(?,?,?,1,?)
            ON CONFLICT(scope,tenant,brand) DO UPDATE SET complete=1,updated=excluded.updated''',
            (scope, tenant, brand, time.time()))
