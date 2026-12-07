"""R-13 (Phase 2): the MCP tool boundary must not fall back to a silent
default identity. Identity comes from the transport context (token
middleware) or the explicit resolver an entry point injects; when
neither yields an identity, tool execution is denied — an unknown actor
must not retrieve anything (pairs with R-8).
"""

from __future__ import annotations

import inspect

import pytest

from codeatlas import mcp_server
from codeatlas.mcp_server import CURRENT_MCP_IDENTITY, McpIdentity, build_mcp


class FakeFastMCP:
    def __init__(self, *_args, **_kwargs):
        self.registered: dict[str, object] = {}

    def tool(self, **_kwargs):
        def register(function):
            self.registered[function.__name__] = function
            return function

        return register

    def streamable_http_app(self):
        return object()


class Retriever:
    def __init__(self):
        self.vector_store = type("Store", (), {"count": lambda self: 0})()

    def allowed_repositories(self, *_args, **_kwargs):
        return []


def fake_settings() -> object:
    return type(
        "Settings",
        (),
        {"mcp_allowed_hosts": ("localhost",), "public_origin": "https://example.com"},
    )()


def build(monkeypatch: pytest.MonkeyPatch, **kwargs):
    monkeypatch.setattr(mcp_server, "FastMCP", FakeFastMCP)
    mcp, _raw_app, _http_app = build_mcp(
        fake_settings(),
        object(),
        Retriever(),
        knowledge_search=object(),
        **kwargs,
    )
    return mcp


def test_build_mcp_has_no_default_identity_parameter() -> None:
    assert "default_identity" not in inspect.signature(build_mcp).parameters


def test_build_mcp_rejects_default_identity_kwarg(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with pytest.raises(TypeError):
        build(
            monkeypatch,
            default_identity=McpIdentity(
                scopes=frozenset({"status"}), repository_ids=()
            ),
        )


def test_tools_deny_execution_without_any_identity(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mcp = build(monkeypatch)
    list_repositories = mcp.registered["list_repositories"]
    with pytest.raises(PermissionError):
        list_repositories()


def test_tools_deny_execution_when_resolver_yields_none(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mcp = build(monkeypatch, identity_resolver=lambda: None)
    with pytest.raises(PermissionError):
        mcp.registered["index_status"]()


def test_tools_execute_with_transport_context_identity(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mcp = build(monkeypatch)
    identity = McpIdentity(scopes=frozenset({"status"}), repository_ids=())
    marker = CURRENT_MCP_IDENTITY.set(identity)
    try:
        assert mcp.registered["list_repositories"]() == []
    finally:
        CURRENT_MCP_IDENTITY.reset(marker)
