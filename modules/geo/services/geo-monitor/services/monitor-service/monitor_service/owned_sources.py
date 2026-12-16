"""Domain rules and article URL identity; no pages are crawled or fetched here."""
import ipaddress
import re
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode, quote

MAX_OWNED_ARTICLES = 500


def article_key(value):
    if not isinstance(value, str) or not value or re.search(r'[\s\\\x00-\x1f]', value):
        return None
    try:
        u = urlsplit(value)
        if u.scheme not in ('http', 'https') or not u.hostname or u.username or u.password:
            return None
        host = u.hostname.encode('idna').decode().lower()
        port = u.port
        if ':' in host:
            host = '[' + host + ']'
        netloc = host + (':' + str(port) if port and (u.scheme, port) not in {('http', 80), ('https', 443)} else '')
        query = [(k, v) for k, v in parse_qsl(u.query, keep_blank_values=True)
                 if not k.lower().startswith('utm_') and k.lower() not in {'gclid', 'fbclid'}]
        # WHATWG URLSearchParams.sort is stable, including repeated article IDs.
        path = quote(u.path or '/', safe="/%:@!$&'()*+,;=-._~[]|")
        query.sort(key=lambda pair: pair[0].encode('utf-16-be'))
        encoded = urlencode(query, safe='*').replace('~', '%7E')
        return urlunsplit((u.scheme, netloc, path, encoded, ''))
    except (ValueError, UnicodeError):
        return None


def normalize_domain(value):
    value = value.strip()
    try:
        u = urlsplit(value if '://' in value else 'https://' + value)
        if u.scheme not in ('http', 'https') or u.username or u.password or u.port or u.path not in ('', '/') or u.query or u.fragment:
            raise ValueError()
        host = (u.hostname or '').rstrip('.').encode('idna').decode().lower()
        if len(host) > 253 or '.' not in host or any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in host.split('.')):
            raise ValueError()
        try:
            ipaddress.ip_address(host)
        except ValueError:
            return host
    except (ValueError, UnicodeError):
        pass
    raise ValueError('请填写完整域名，例如 example.com；不包含文章路径、端口或查询参数。')


def matches_domain(url, rule):
    key = article_key(url)
    if not key:
        return False
    host = urlsplit(key).hostname
    domain = rule['domain']
    return host == domain or bool(rule.get('include_subdomains', True) and host.endswith('.' + domain))


QUALIFICATION_VERSION = 'confirmed-url-v1'


def confirmed_keys(sources):
    return {key for row in sources if isinstance(row, dict)
            and row.get('confirmed', row.get('origin') != 'owned-domain') is True
            and (key := article_key(row.get('url')))}


def classify_source(citation, keys, rules):
    url = citation.get('source_url', '')
    key = article_key(url)
    rule = next((r for r in rules if matches_domain(url, r)), None) if key else None
    reason = ('article' if key and key in keys else 'domain' if rule else
              'provider' if citation.get('is_my_source') is True else 'public' if key else 'unknown')
    row = {**citation, 'normalized_url': key, 'match_reason': reason, 'confirmed_article': reason == 'article'}
    if reason in ('article', 'domain'):
        row['is_my_source'] = True  # legacy related-source indicator, NOT qualification
    return row, rule


def qualify_answer(snapshot, keys, rules=()):
    """Use only evidence attached to this answer; never join two platforms."""
    from .answer_archive import mention_status
    mention = mention_status(snapshot)
    citations = snapshot.get('citations')
    reported = isinstance(citations, list)
    if reported:
        snapshot['citations'] = [classify_source(c, keys, rules)[0] for c in citations if isinstance(c, dict)]
    hit = any(c['confirmed_article'] for c in snapshot['citations']) if reported else None
    collected = bool((snapshot.get('raw_response') or '').strip())
    status = ('pending' if not collected or mention is None or not reported else
              'qualified' if mention and hit else 'not_qualified')
    snapshot.update(qualification=status, confirmed_article_hit=hit, brand_mentioned=mention)
    return status


def discover_sources(citations, rules, sources, timestamp):
    """Discover candidates, never promote a domain or provider flag to an article."""
    from uuid import uuid4
    rows = [dict(row) for row in sources]
    known = {article_key(row['url']) for row in rows}
    keys = confirmed_keys(rows)
    marked = []
    for citation in citations:
        row, rule = classify_source(citation, keys, rules)
        url, key = row.get('source_url', ''), row['normalized_url']
        if key and key in known:
            row['is_my_source'] = True
        if rule and key not in known and len(rows) < MAX_OWNED_ARTICLES and len(url) <= 4096:
            title = row.get('source_title') or url
            rows.append({'id': str(uuid4()), 'url': url, 'title': str(title)[:500], 'confirmed': False,
                         'created_at': timestamp, 'origin': 'owned-domain', 'domain_id': rule['id']})
            known.add(key)
        marked.append(row)
    return rows, marked
