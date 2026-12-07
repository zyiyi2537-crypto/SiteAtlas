"""Interactive, expiring platform login sessions for the web monitor."""
from __future__ import annotations

import asyncio
import base64
import os
import secrets
import sys
import time
from typing import Annotated, Literal, Union

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter(prefix="/authorization", tags=["authorization"])
URLS = {
    "deepseek": "https://chat.deepseek.com/sign_in",
    "doubao": "https://www.doubao.com/chat/",
    "yuanbao": "https://yuanbao.tencent.com/",
    "wenxin": "https://chat.baidu.com/",
    "qwen": "https://www.qianwen.com/",
}
_sessions: dict[str, dict] = {}
TTL = 600
VIEWPORT = {"width": 1280, "height": 900}


class StartRequest(BaseModel):
    engine: Literal["deepseek", "doubao", "yuanbao", "wenxin", "qwen"]


class ClickAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["click"]
    x: int = Field(ge=0, lt=VIEWPORT["width"], strict=True)
    y: int = Field(ge=0, lt=VIEWPORT["height"], strict=True)


class TextAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["text"]
    text: str = Field(min_length=1, max_length=4096)


class KeyAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["key"]
    key: Literal["Enter", "Backspace", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]


InputAction = Annotated[Union[ClickAction, TextAction, KeyAction], Field(discriminator="action")]


def _mode(session: dict) -> str:
    return session.get("mode", "browser")


async def _close(session: dict) -> None:
    for key in ("context", "browser"):
        obj = session.pop(key, None)
        if obj:
            try:
                await obj.close()
            except Exception:
                pass
    pw = session.pop("pw", None)
    if pw:
        try:
            await pw.stop()
        except Exception:
            pass


async def shutdown() -> None:
    for sid in list(_sessions):
        session = _sessions.pop(sid, None)
        if session:
            async with session["lock"]:
                await _close(session)


async def _expire(sid: str) -> None:
    await asyncio.sleep(TTL)
    session = _sessions.pop(sid, None)
    if session:
        async with session["lock"]:
            await _close(session)


async def _initialize(sid: str, engine: str) -> None:
    resources = {}
    try:
        from playwright.async_api import async_playwright
        from .browser import get_context_options, _pick_profile, _windows_profile_for_browser
        session = _sessions.get(sid)
        if session is None:
            return
        remote = _mode(session) == "remote"
        if remote and sys.platform.startswith("linux"):
            from .xvfb import start_xvfb
            if not await asyncio.to_thread(start_xvfb):
                raise RuntimeError("Xvfb display unavailable")
        pw = await async_playwright().start()
        resources["pw"] = pw
        options = {"headless": False}
        if os.name == "nt":
            options["channel"] = "chrome"
        elif remote and sys.platform.startswith("linux"):
            options["args"] = ["--no-sandbox", "--disable-dev-shm-usage"]
        browser = await pw.chromium.launch(**options)
        resources["browser"] = browser
        profile = _windows_profile_for_browser(_pick_profile(), browser)
        context_options = get_context_options(profile=profile)
        if remote:
            context_options.update(viewport=VIEWPORT.copy(), device_scale_factor=1)
        context = await browser.new_context(**context_options)
        resources["context"] = context
        page = await context.new_page()
        resources["page"] = page
        from .session_verifier import is_account_endpoint, account_login_state
        async def observe_account(response):
            if is_account_endpoint(engine, response.url):
                try:
                    payload = await response.json() if response.status == 200 else None
                    verdict = account_login_state(engine, response.status, payload)
                    current = _sessions.get(sid)
                    if current is not None and verdict is not None:
                        current["account_verified"] = verdict
                except Exception:
                    pass
        page.on("response", observe_account)
        try:
            await page.goto(URLS[engine], wait_until="domcontentloaded", timeout=30000)
        except Exception:
            # Keep the window usable while the platform loads slowly.
            if page.is_closed():
                raise
        session = _sessions.get(sid)
        if session is None:
            await _close(resources)
            return
        async with session["lock"]:
            if _sessions.get(sid) is not session:
                await _close(resources)
                return
            session.update(resources, status="pending")
    except Exception:
        await _close(resources)
        session = _sessions.get(sid)
        if session is not None:
            session.update(status="error", error="登录窗口启动失败，请检查 Chrome 和浏览器服务运行环境。")


@router.post("/start")
async def start(payload: StartRequest):
    for sid, session in list(_sessions.items()):
        if session["engine"] == payload.engine and session["status"] in {"starting", "pending"}:
            return {"session_id": sid, "status": session["status"], "mode": _mode(session)}
    sid = secrets.token_urlsafe(24)
    mode = "remote" if os.environ.get("MONITOR_REMOTE_AUTH") == "1" else "browser"
    _sessions[sid] = {"engine": payload.engine, "created": time.monotonic(), "mode": mode,
                      "status": "starting", "lock": asyncio.Lock()}
    asyncio.create_task(_initialize(sid, payload.engine))
    asyncio.create_task(_expire(sid))
    return {"session_id": sid, "status": "starting", "mode": mode}


@router.get("/{sid}")
async def status(sid: str):
    session = _sessions.get(sid)
    if not session:
        return {"status": "expired"}
    async with session["lock"]:
        mode = _mode(session)
        if session["status"] != "pending":
            return {"status": session["status"], "error": session.get("error"), "mode": mode}
        page = session.get("page")
        if not page or page.is_closed():
            session.update(status="cancelled")
            await _close(session)
            return {"status": "cancelled", "mode": mode}
        from .session_verifier import _PAGE_SIGNALS, ACCOUNT_ENDPOINTS
        try:
            signals = await page.evaluate(_PAGE_SIGNALS)
            account = session.get("account_verified")
            logged_in = (signals.get("input") and not signals.get("login")
                         and not signals.get("challenge")
                         and (session["engine"] not in ACCOUNT_ENDPOINTS or account is True))
            if logged_in:
                state = await session["context"].storage_state()
                from .session_store import save_storage_state
                save_storage_state(session["engine"], state)
                session.update(status="done")
                await _close(session)
                return {"status": "done", "local_saved": True, "mode": mode}
        except Exception:
            return {"status": "pending", "mode": mode, "detail": "请完成平台验证后继续。"}
        return {"status": "pending", "mode": mode}


def _remote_session(sid: str) -> dict:
    session = _sessions.get(sid)
    if not session:
        raise HTTPException(404, "授权会话已过期")
    if _mode(session) != "remote":
        raise HTTPException(409, "该会话使用本机浏览器窗口")
    return session


def _remote_page(sid: str, session: dict):
    page = session.get("page")
    if (_sessions.get(sid) is not session or session["status"] != "pending"
            or not page or page.is_closed()):
        raise HTTPException(409, "授权页面尚未就绪或已结束")
    return page


@router.get("/{sid}/screenshot")
async def screenshot(sid: str):
    session = _remote_session(sid)
    async with session["lock"]:
        page = _remote_page(sid, session)
        try:
            image = await page.screenshot(type="jpeg", quality=70, full_page=False, timeout=10000)
        except Exception:
            raise HTTPException(502, "授权页面截图失败，请稍后重试") from None
        return {"image": "data:image/jpeg;base64," + base64.b64encode(image).decode("ascii"),
                "width": VIEWPORT["width"], "height": VIEWPORT["height"], "mode": "remote"}


@router.post("/{sid}/action")
async def action(sid: str, payload: InputAction):
    session = _remote_session(sid)
    async with session["lock"]:
        page = _remote_page(sid, session)
        try:
            if payload.action == "click":
                await asyncio.wait_for(page.mouse.click(payload.x, payload.y), timeout=5)
            elif payload.action == "text":
                await page.keyboard.insert_text(payload.text)
            else:
                await page.keyboard.press(payload.key)
        except Exception:
            raise HTTPException(502, "授权页面操作失败，请稍后重试") from None
        return {"ok": True}


@router.delete("/{sid}")
async def cancel(sid: str):
    session = _sessions.pop(sid, None)
    if session:
        async with session["lock"]:
            await _close(session)
    return {"status": "cancelled"}
