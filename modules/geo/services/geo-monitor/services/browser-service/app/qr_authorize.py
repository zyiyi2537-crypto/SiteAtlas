"""扫码协助授权 —— 有状态二维码流(qwen/文心/元宝 等只能扫码的引擎)。

流程:
  start(engine) → 开一个浏览器到登录页 → 抓二维码图 → 返回 {session_id, qr_image}
  poll(session_id) → 已登录?→ 是:抓 storage_state 入池、关页、done;
                                否:二维码可能刷新 → 重抓返回 pending+qr_image
浏览器页在 start..poll 之间一直开着(模块级 _sessions 持有),过期(QR_TTL)清掉。

无密码(扫码),所以不存 credentials;auth_type='qr'。掉线后靠看板告警 + 人工重扫。
"""

from __future__ import annotations

import asyncio
import base64
import os
import secrets
import time
from typing import Optional

import httpx

_POOL_URL = os.environ.get("ENGINE_SESSION_POOL_URL", "").rstrip("/")
_SERVICE_TOKEN = os.environ.get("ENGINE_SESSION_SERVICE_TOKEN", "")
_QR_TTL = int(os.environ.get("QR_SESSION_TTL_SEC", "300"))

# session_id -> {ctx, page, engine, created}
_sessions: dict = {}

# 每引擎:登录页 + 进入扫码前要点的按钮 + 二维码选择器 + 登录成功判定
_QR_CONFIG = {
    "deepseek": {
        "url": "https://chat.deepseek.com/sign_in",
        "pre_click": [],
        "qr_tab": ["text=微信扫码登录", "text=扫码登录", "text=Log in with WeChat", "text=扫码"],
        "qr_sel": ["canvas", "img[src*='qr']", "[class*='qrcode']", "[class*='QRCode']"],
        "success": ["textarea", "text=新建对话", "text=New chat"],
        "login_hint": ["扫码", "二维码", "登录"],
    },
    "doubao": {
        "url": "https://www.doubao.com/chat/",
        "pre_click": ["text=登录", "text=登录/注册", "text=手机号登录"],
        "qr_tab": ["text=抖音扫码登录", "text=扫码登录", "text=抖音扫码"],
        "qr_sel": ["iframe", "canvas", "img[src*='qr']", "[class*='qrcode']", "[class*='QRCode']"],
        "success": ["textarea", "[contenteditable='true']", "text=开启新对话"],
        "login_hint": ["抖音扫码", "扫码", "二维码", "登录"],
    },
    "qwen": {
        # 二维码在 passport.qianwen.com 的 iframe 里,需先点"扫码登录"tab
        "url": "https://www.qianwen.com/",
        "pre_click": ["text=登录", "text=立即登录"],
        "qr_tab": ["text=扫码登录", "text=扫码"],
        "qr_sel": ["[class*='QRCode']", "[class*='QRCodeWrapper']", "iframe[src*='passport']",
                   "canvas", "img[src*='qr']"],
        "success": ["textarea", "text=新建对话"],
        "login_hint": ["扫码", "二维码", "登录"],
    },
    "wenxin": {
        "url": "https://chat.baidu.com/",
        "pre_click": ["text=登录", "text=请登录"],
        "qr_sel": ["img[src*='qr']", "canvas", "[class*='qrcode']", "[class*='qrimg']"],
        "success": ["text=开启新对话", "textarea"],
        "login_hint": ["扫码", "二维码"],
    },
    "yuanbao": {
        "url": "https://yuanbao.tencent.com/",
        "pre_click": ["text=登录", "text=立即登录"],
        "qr_sel": ["iframe[src*='wx']", "img[src*='qr']", "canvas", "[class*='qrcode']"],
        "success": ["text=开启新对话", "textarea"],
        "login_hint": ["微信扫码", "二维码"],
    },
}


def supports_qr(engine: str) -> bool:
    return engine in _QR_CONFIG


async def _grab_qr(page, cfg) -> Optional[str]:
    """Capture a visible QR element from the page or its login frames."""
    roots = [page, *page.frames]
    for root in roots:
        for sel in cfg["qr_sel"]:
            try:
                el = root.locator(sel).first
                if await el.is_visible(timeout=350):
                    png = await el.screenshot(timeout=2500)
                    return "data:image/png;base64," + base64.b64encode(png).decode("ascii")
            except Exception:  # noqa: BLE001
                continue
    return None


async def _is_logged_in(page, cfg) -> bool:
    if await _grab_qr(page, cfg):
        return False
    for sel in cfg["success"]:
        try:
            if await page.locator(sel).first.is_visible(timeout=800):
                # 仍显示登录二维码则不算(有些页登录后才隐藏)
                return True
        except Exception:  # noqa: BLE001
            pass
    return False


def _gc():
    now = time.time()
    for sid in list(_sessions.keys()):
        if now - _sessions[sid]["created"] > _QR_TTL:
            s = _sessions.pop(sid, None)
            if s:
                asyncio.create_task(_close(s))


async def _close(s):
    try:
        await s["ctx"].close()
    except Exception:  # noqa: BLE001
        pass
    if s.get("browser"):
        try:
            await s["browser"].close()
        except Exception:  # noqa: BLE001
            pass
    if s.get("pw"):
        try:
            await s["pw"].stop()
        except Exception:  # noqa: BLE001
            pass


async def qr_start(engine: str) -> dict:
    """Start browser initialization in the background and return a pollable id."""
    if engine not in _QR_CONFIG:
        return {"error": "unsupported"}
    _gc()
    sid = secrets.token_urlsafe(12)
    _sessions[sid] = {"engine": engine, "created": time.time(), "status": "starting"}
    asyncio.create_task(_initialize_qr(sid, engine))
    return {"session_id": sid, "status": "starting", "qr_image": None, "error": None}


async def _initialize_qr(sid: str, engine: str) -> None:
    ctx = browser = pw = None
    try:
        cfg = _QR_CONFIG[engine]
        from .browser import get_context_options, _pick_profile
        from .xvfb import start_xvfb
        profile = _pick_profile(platform_filter="Linux x86_64")
        opts = get_context_options(profile=profile)
        from cloakbrowser import launch_context_async
        ctx = await launch_context_async(headless=False, **opts)
    except Exception as launch_error:
        if "license" not in repr(launch_error).lower() and "claim" not in repr(launch_error).lower():
            current = _sessions.get(sid)
            if current is not None:
                current.update(status="error", error=f"browser_start_failed: {launch_error!r}"[:200])
            await _close({"ctx": ctx, "browser": browser, "pw": pw})
            return
        try:
            start_xvfb()
            from playwright.async_api import async_playwright
            pw = await async_playwright().start()
            from .anti_detect import get_launch_options
            launch_options = get_launch_options(headless=False, profile=profile)
            launch_options["executable_path"] = "/ms-playwright/chromium-1248/chrome-linux64/chrome"
            browser = await pw.chromium.launch(**launch_options)
            ctx = await browser.new_context(**opts)
        except Exception as fallback_error:  # noqa: BLE001
            current = _sessions.get(sid)
            if current is not None:
                current.update(status="error", error=f"browser_fallback_failed: {fallback_error!r}"[:200])
            await _close({"ctx": ctx, "browser": browser, "pw": pw})
            return
    page = await ctx.new_page()
    try:
        await page.goto(cfg["url"], wait_until="domcontentloaded", timeout=45000)
        for sel in cfg["pre_click"]:
            try:
                el = page.locator(sel).first
                if await el.is_visible(timeout=700):
                    await el.click(timeout=1000)
                    break
            except Exception:  # noqa: BLE001
                pass
        for sel in cfg.get("qr_tab", []):
            try:
                el = page.locator(sel).first
                if await el.is_visible(timeout=700):
                    await el.click(timeout=1000)
                    break
            except Exception:  # noqa: BLE001
                pass
        qr = None
        for _ in range(16):
            qr = await _grab_qr(page, cfg)
            if qr:
                break
            await asyncio.sleep(0.75)
        current = _sessions.get(sid)
        if current is None:
            await _close({"ctx": ctx, "browser": browser, "pw": pw})
            return
        if not qr:
            try:
                title = await page.title()
                body = (await page.locator("body").inner_text(timeout=2000))[:300]
                diagnostic = f"qr_not_found url={page.url!r} title={title!r} body={body!r}"
            except Exception as diagnostic_error:  # noqa: BLE001
                diagnostic = f"qr_not_found diagnostics_failed={diagnostic_error!r}"
            await _close({"ctx": ctx, "browser": browser, "pw": pw})
            current.update(status="error", error=diagnostic[:450])
            return
        current.update(ctx=ctx, page=page, browser=browser, pw=pw, status="pending", qr_image=qr)
    except Exception as exc:
        await _close({"ctx": ctx, "browser": browser, "pw": pw})
        current = _sessions.get(sid)
        if current is not None:
            current.update(status="error", error=repr(exc)[:200])


async def qr_poll(session_id: str) -> dict:
    """Return startup state, refreshed QR, or completed authorization."""
    s = _sessions.get(session_id)
    if not s:
        return {"status": "expired"}
    if s.get("status") == "starting":
        return {"status": "starting"}
    if s.get("status") == "error":
        _sessions.pop(session_id, None)
        return {"status": "error", "error": s.get("error", "qr_not_found")}
    if not s.get("page"):
        return {"status": "pending", "qr_image": s.get("qr_image")}
    cfg = _QR_CONFIG[s["engine"]]
    page = s["page"]
    try:
        if await _is_logged_in(page, cfg):
            state = await s["ctx"].storage_state()
            uploaded = False
            local_saved = False
            err = None
            try:
                from .session_store import save_storage_state
                save_storage_state(s["engine"], state)
                local_saved = True
            except Exception as e:  # noqa: BLE001
                err = f"local save failed: {e!r}"[:150]
            if _POOL_URL and _SERVICE_TOKEN:
                try:
                    with httpx.Client(timeout=20) as c:
                        r = c.post(
                            f"{_POOL_URL}/api/engine-sessions/upload",
                            headers={"X-Service-Token": _SERVICE_TOKEN, "Content-Type": "application/json"},
                            json={"engine": s["engine"], "storage_state": state,
                                  "source_label": f"qr:{session_id}", "auth_type": "qr",
                                  "ttl_days": 14},
                        )
                    uploaded = (r.status_code == 201)
                    if not uploaded:
                        err = f"upload HTTP {r.status_code}"
                except Exception as e:  # noqa: BLE001
                    err = f"upload failed: {e!r}"[:150]
            _sessions.pop(session_id, None)
            await _close(s)
            return {"status": "done", "uploaded": uploaded, "local_saved": local_saved, "error": err}
        # 未登录 → 重抓二维码(可能已刷新)
        qr = await _grab_qr(page, cfg)
        if qr:
            s["qr_image"] = qr
        return {"status": "pending", "qr_image": s.get("qr_image")}
    except Exception as e:  # noqa: BLE001
        return {"status": "error", "error": repr(e)[:200]}
