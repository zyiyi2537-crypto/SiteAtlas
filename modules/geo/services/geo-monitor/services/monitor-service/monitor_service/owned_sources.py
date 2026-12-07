"""Domain rules and article URL identity; no pages are crawled or fetched here."""
import ipaddress
import re
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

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
        return urlunsplit((u.scheme, netloc, u.path or '/', urlencode(sorted(query, key=lambda pair: pair[0])), ''))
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


def discover_sources(citations, rules, sources, timestamp):
    """A citation is owned only on an exact URL or a configured DNS boundary."""
    from uuid import uuid4
    rows = [dict(row) for row in sources]
    known = {article_key(row['url']) for row in rows}
    marked = []
    for citation in citations:
        row = dict(citation)
        url = row.get('source_url', '')
        key = article_key(url)
        rule = next((r for r in rules if matches_domain(url, r)), None)
        if key and (rule or key in known):
            row['is_my_source'] = True
        if rule and key not in known and len(rows) < 500 and len(url) <= 4096:
            title = row.get('source_title') or url
            rows.append({'id': str(uuid4()), 'url': url, 'title': str(title)[:500],
                         'created_at': timestamp, 'origin': 'owned-domain', 'domain_id': rule['id']})
            known.add(key)
        marked.append(row)
    return rows, marked
