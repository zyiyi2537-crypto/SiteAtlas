"""账号授权器 —— 服务端自动登录,抓登录态入池(全自动授权的核心)。

支持「密码自动登录」(deepseek 已验证):管理台填 账号+密码 → 这里 server 端
跑一次登录 → 抓 storage_state → POST 到账号池 upload 端点。掉登录后由守护进程
用存的密码再调本函数自动重登。

扫码协助、API Key 走别的路径(不在本模块)。qwen/文心 因反爬保留浏览器、且 qwen
无密码登录,故本模块当前主要服务 deepseek(及任何有密码登录的引擎)。
"""

from __future__ import annotations

import asyncio
import json
import os
from typing import Optional

import httpx

_POOL_URL = os.environ.get("ENGINE_SESSION_POOL_URL", "").rstrip("/")
# upload 用 service token(browser-service 本就有,用于 check-out/in);后端 upload 已接受它
_SERVICE_TOKEN = os.environ.get("ENGINE_SESSION_SERVICE_TOKEN", "")

# Platform-specific password-entry points. Extra verification is reported as
# a distinct outcome; it must never be mistaken for a successful login.
_LOGIN_CONFIG = {
    "deepseek": {
        "url": "https://chat.deepseek.com/sign_in",
        "pw_login_btn": ["text=Login with password", "text=密码登录"],
        "identifier_sel": ["input:not([type=password])"],
        "password_sel": ["input[type=password]"],
        "submit": ["button:has-text('登录')", "button:has-text('Log in')"],
        "success": [":text-is('New chat')", "text=开启新对话"],
        "profile_platform": "Linux x86_64",
    },
    "doubao": {
        "url": "https://www.doubao.com/chat/",
        "pw_login_btn": ["text=账号密码登录", "text=密码登录"],
        "identifier_sel": ["input[placeholder*='手机号']", "input[placeholder*='账号']", "input[type=tel]", "input:not([type=password])"],
        "password_sel": ["input[type=password]"],
        "submit": ["button:has-text('登录')", "button:has-text('下一步')"],
        "success": ["[contenteditable='true']", "textarea", "text=开启新对话"],
        "profile_platform": "Linux x86_64",
    },
    "yuanbao": {
        "url": "https://yuanbao.tencent.com/",
        "pw_login_btn": ["text=账号密码登录", "text=密码登录"],
        "identifier_sel": ["input[placeholder*='手机号']", "input[placeholder*='账号']", "input[type=tel]", "input:not([type=password])"],
        "password_sel": ["input[type=password]"],
        "submit": ["button:has-text('登录')", "button:has-text('确定')"],
        "success": ["textarea", "[contenteditable='true']", "text=开启新对话"],
        "profile_platform": "Linux x86_64",
    },
    "wenxin": {
        "url": "https://chat.baidu.com/",
        "pw_login_btn": ["text=账号密码登录", "text=密码登录"],
        "identifier_sel": ["input[placeholder*='手机号']", "input[placeholder*='用户名']", "input[type=tel]", "input:not([type=password])"],
        "password_sel": ["input[type=password]"],
        "submit": ["button:has-text('登录')", "button:has-text('确定')"],
        "success": ["textarea", "[contenteditable='true']", "text=开启新对话"],
        "profile_platform": "Linux x86_64",
    },
    "qwen": {
        "url": "https://www.qianwen.com/",
        "pw_login_btn": ["text=账号密码登录", "text=密码登录", "text=密码登录/注册"],
        "identifier_sel": ["input[placeholder*='手机号']", "input[placeholder*='账号']", "input[type=tel]", "input:not([type=password])"],
        "password_sel": ["input[type=password]"],
        "submit": ["button:has-text('登录')", "button:has-text('确定')"],
        "success": ["textarea", "[contenteditable='true']", "text=新建对话"],
        "profile_platform": "Linux x86_64",
    },
}


def supports_password(engine: str) -> bool:
    return engine in _LOGIN_CONFIG


def _mask(identifier: str) -> str:
    """掩码展示用:foo@bar.com → fo***@bar.com。"""
    if "@" in identifier:
        u, d = identifier.split("@", 1)
        return (u[:2] + "***") + "@" + d
    return identifier[:3] + "***" + identifier[-2:] if len(identifier) > 5 else identifier


async def authorize_password(
    engine: str,
    identifier: str,
    password: str,
    *,
    proxy: Optional[dict] = None,
    upload: bool = True,
    ttl_days: int = 14,
) -> dict:
    """服务端用 账号+密码 自动登录,抓登录态(可选入池)。

    返回 {ok, error, account_handle, uploaded}。
    error:'unsupported'|'bad_credentials'|'login_failed'|'<异常>'。
    """
    cfg = _LOGIN_CONFIG.get(engine)
    if not cfg:
        return {"ok": False, "error": "unsupported"}

    from cloakbrowser import launch_context_async
    from .browser import get_context_options, _pick_profile

    # deepseek 等国内引擎从国内 IP 登录页有摩擦,默认走配置的出口代理(与运行时一致)。
    # caller 没传 proxy 且该引擎在 PROXY_ENGINES 里 → 自动从 env 构造。
    if proxy is None:
        proxy_engines = [e.strip() for e in os.environ.get("PROXY_ENGINES", "").split(",") if e.strip()]
        server = os.environ.get("ENGINE_PROXY_SERVER", "").strip()
        user = os.environ.get("ENGINE_PROXY_USER", "").strip()
        pw = os.environ.get("ENGINE_PROXY_PASS", "").strip()
        if engine in proxy_engines and server and user and pw:
            proxy = {"server": server, "username": f"{user}-session-authz", "password": pw}

    opts = get_context_options(profile=_pick_profile(platform_filter=cfg["profile_platform"]))
    if proxy:
        opts["proxy"] = proxy
    ctx = await launch_context_async(headless=False, **opts)
    pg = await ctx.new_page()
    try:
        await pg.goto(cfg["url"], wait_until="domcontentloaded", timeout=45000)
        await asyncio.sleep(5)
        for selector in cfg["pw_login_btn"]:
            try:
                button = pg.locator(selector).first
                if await button.is_visible(timeout=1200):
                    await button.click(timeout=2000)
                    break
            except Exception:  # noqa: BLE001
                pass
        await asyncio.sleep(1.5)

        async def first_visible(selectors):
            for selector in selectors:
                try:
                    candidate = pg.locator(selector).first
                    if await candidate.is_visible(timeout=700):
                        return candidate
                except Exception:  # noqa: BLE001
                    pass
            return None

        account_input = await first_visible(cfg["identifier_sel"])
        password_input = await first_visible(cfg["password_sel"])
        if account_input is None or password_input is None:
            body = (await pg.locator("body").inner_text(timeout=3000))[:500]
            if any(word in body for word in ("扫码", "二维码", "验证码", "短信", "微信登录", "抖音登录")):
                return {"ok": False, "error": "verification_required"}
            return {"ok": False, "error": "password_form_not_found"}
        await account_input.fill(identifier)
        await password_input.fill(password)
        submitted = False
        for selector in cfg["submit"]:
            try:
                button = pg.locator(selector).first
                if await button.is_visible(timeout=900):
                    await button.click(timeout=1800)
                    submitted = True
                    break
            except Exception:  # noqa: BLE001
                pass
        if not submitted:
            await password_input.press("Enter")

        ok = False
        for _ in range(15):
            await asyncio.sleep(2)
            for selector in cfg["success"]:
                try:
                    if await pg.locator(selector).first.is_visible(timeout=350):
                        ok = True
                        break
                except Exception:  # noqa: BLE001
                    pass
            if ok:
                break
        if not ok:
            try:
                body = (await pg.locator("body").inner_text(timeout=3000))[:500]
            except Exception:  # noqa: BLE001
                body = ""
            if any(word in body for word in ("验证码", "短信验证", "邮箱验证", "安全验证", "扫码确认")):
                return {"ok": False, "error": "verification_required"}
            if any(word in body.lower() for word in ("incorrect password", "invalid password", "密码错误", "账号或密码错误")):
                return {"ok": False, "error": "bad_credentials"}
            return {"ok": False, "error": "login_failed"}

        state = await ctx.storage_state()
        handle = _mask(identifier)
        result = {"ok": True, "error": None, "account_handle": handle, "uploaded": False,
                  "local_saved": False}
        try:
            from .session_store import save_storage_state
            save_storage_state(engine, state)
            result["local_saved"] = True
        except Exception as e:  # noqa: BLE001
            result["error"] = f"local save failed: {e!r}"[:150]
        # 加密存凭证(identifier+password),供掉线自动续期重登
        from . import crypto
        enc_cred = crypto.encrypt(json.dumps({"identifier": identifier, "password": password}))
        if upload and _POOL_URL and _SERVICE_TOKEN:
            try:
                with httpx.Client(timeout=20) as c:
                    r = c.post(
                        f"{_POOL_URL}/api/engine-sessions/upload",
                        headers={"X-Service-Token": _SERVICE_TOKEN, "Content-Type": "application/json"},
                        json={"engine": engine, "storage_state": state,
                              # 每账号唯一 source_label(=标识),避免 upsert 把多账号合并成一行
                              "source_label": f"authz:{identifier}", "account_handle": handle,
                              "ttl_days": ttl_days,
                              "auth_type": "password", "credentials": enc_cred},
                    )
                result["uploaded"] = (r.status_code == 201)
                if r.status_code != 201:
                    result["error"] = f"upload HTTP {r.status_code}"
            except Exception as e:  # noqa: BLE001
                result["error"] = f"upload failed: {e!r}"[:200]
        return result
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": repr(e)[:200]}
    finally:
        try:
            await ctx.close()
        except Exception:  # noqa: BLE001
            pass
