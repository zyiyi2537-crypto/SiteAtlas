"""Public HTTPS destinations for custom, credential-bearing provider requests."""
from contextlib import contextmanager
import http.client
import ipaddress
import re
import socket
import ssl
from urllib.parse import urlsplit
from urllib.request import Request

try:
    from model_client import endpoint
except ImportError:  # package import
    from .model_client import endpoint


def chat_endpoint(value: str) -> str:
    value = value.strip()
    if (not value.lower().startswith("https://") or len(value) > 2048
            or any(c in value for c in "\\?#") or re.search(r"[\x00-\x20\x7f]", value)):
        raise ValueError("API 地址必须是公网 HTTPS 地址，不能包含查询参数、片段或空白。")
    try:
        parsed = urlsplit(value)
        if (not parsed.hostname or parsed.username is not None or parsed.password is not None
                or parsed.port == 0 or not parsed.netloc.isascii() or not parsed.path.isascii()):
            raise ValueError()
    except ValueError:
        raise ValueError("API 地址无效，请检查域名、端口，不要在地址中填写账号或密码。") from None
    if parsed.path.rstrip("/").endswith("/responses"):
        raise ValueError("此平台使用 Chat Completions 接口，不支持 Responses 地址。")
    return endpoint(value, "chat")


def public_ips(url: str) -> list[str]:
    parsed = urlsplit(url)
    try:
        rows = socket.getaddrinfo(parsed.hostname, parsed.port or 443, type=socket.SOCK_STREAM)
    except OSError:
        raise ValueError("无法解析 API 域名，请检查地址。") from None
    ips = list(dict.fromkeys(r[4][0] for r in rows))
    for addr in ips:
        ip = ipaddress.ip_address(addr)
        if not ip.is_global or ip.is_multicast or (ip.version == 6 and (ip.ipv4_mapped or ip.sixtofour or ip.teredo)):
            raise ValueError("API 地址只能指向公网服务器，不能使用本机、内网或保留地址。")
    if not ips:
        raise ValueError("API 域名没有可用的公网地址。")
    return ips


@contextmanager
def public_request(request: Request, timeout: float):
    """Pin the vetted DNS result; TLS still verifies the original host. No redirects."""
    url = request.full_url
    parsed = urlsplit(url)
    host, port = parsed.hostname, parsed.port or 443
    tls = ssl.create_default_context()
    conn = http.client.HTTPSConnection(host, port, timeout=timeout, context=tls)
    addresses = public_ips(url)
    for index, ip in enumerate(addresses):
        try:
            sock = socket.create_connection((ip, port), timeout=timeout)
            break
        except OSError:
            if index + 1 == len(addresses):
                raise
    try:
        with sock:
            conn.sock = tls.wrap_socket(sock, server_hostname=host)
            conn.request(request.get_method(), parsed.path, request.data, dict(request.header_items()))
            with conn.getresponse() as response:
                yield response
    finally:
        conn.close()
