"""Offline lifecycle checks; no real platform login or question is sent."""
import asyncio
import importlib.util
import base64
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import AsyncMock, patch
from pydantic import TypeAdapter, ValidationError
from fastapi import FastAPI
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]


def _ensure_browser_app():
    """Register the browser-service `app` package under the unique name
    `browser_app`. telemetry-service ships a top-level `app` package too;
    binding the bare name here (as this test used to) broke the telemetry
    imports of every later test file in a combined pytest run. The two
    modules imported below are the same files, loaded identically."""
    if 'browser_app' not in sys.modules:
        app_dir = ROOT / 'services/browser-service/app'
        spec = importlib.util.spec_from_file_location(
            'browser_app', app_dir / '__init__.py', submodule_search_locations=[str(app_dir)]
        )
        module = importlib.util.module_from_spec(spec)
        sys.modules['browser_app'] = module
        spec.loader.exec_module(module)


_ensure_browser_app()

from browser_app import interactive_authorization as auth
from browser_app import session_store


class Page:
    def __init__(self, signals):
        self.signals = signals
    def is_closed(self):
        return False
    async def evaluate(self, expression):
        return self.signals


class AuthorizationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncTearDown(self):
        await auth.shutdown()

    def session(self, engine, signals):
        context = AsyncMock()
        context.storage_state.return_value = {'cookies': [{'name': 'fixture'}], 'origins': []}
        session = {'engine': engine, 'status': 'pending', 'lock': asyncio.Lock(),
                   'context': context, 'page': Page(signals)}
        auth._sessions['fixture'] = session
        return session

    async def test_visitor_composer_does_not_save(self):
        self.session('doubao', {'input': True, 'login': False, 'challenge': False})
        with patch.object(session_store, 'save_storage_state') as save:
            self.assertEqual((await auth.status('fixture'))['status'], 'pending')
            save.assert_not_called()

    async def test_login_prompt_and_challenge_block_save(self):
        for signals in ({'input': True, 'login': True}, {'input': True, 'challenge': True}):
            self.session('deepseek', signals)
            with patch.object(session_store, 'save_storage_state') as save:
                self.assertEqual((await auth.status('fixture'))['status'], 'pending')
                save.assert_not_called()

    async def test_confirmed_account_saved_once_and_terminal_retained(self):
        session = self.session('qwen', {'input': True, 'login': False, 'challenge': False})
        context = session['context']
        session['account_verified'] = True
        with patch.object(session_store, 'save_storage_state') as save:
            self.assertTrue((await auth.status('fixture'))['local_saved'])
            self.assertEqual((await auth.status('fixture'))['status'], 'done')
            save.assert_called_once()
        context.close.assert_awaited_once()

    async def test_cancel_closes_context_and_expires_id(self):
        session = self.session('yuanbao', {'input': False})
        context = session['context']
        self.assertEqual((await auth.cancel('fixture'))['status'], 'cancelled')
        context.close.assert_awaited_once()
        self.assertEqual((await auth.status('fixture'))['status'], 'expired')

    async def test_start_returns_id_without_waiting_for_browser(self):
        with patch.object(auth, '_initialize', new=AsyncMock()), patch.object(auth, '_expire', new=AsyncMock()):
            result = await auth.start(auth.StartRequest(engine='wenxin'))
            self.assertEqual(result['status'], 'starting')
            self.assertEqual(len(result['session_id']), 32)
            again = await auth.start(auth.StartRequest(engine='wenxin'))
            self.assertEqual(result['session_id'], again['session_id'])
            await asyncio.sleep(0)

    async def test_remote_mode_is_server_controlled_and_retained(self):
        with patch.dict(os.environ, {'MONITOR_REMOTE_AUTH': '1'}), patch.object(auth, '_initialize', new=AsyncMock()), patch.object(auth, '_expire', new=AsyncMock()):
            result = await auth.start(auth.StartRequest(engine='wenxin'))
            self.assertEqual(result['mode'], 'remote')
            self.assertEqual((await auth.status(result['session_id']))['mode'], 'remote')
            self.assertEqual((await auth.start(auth.StartRequest(engine='wenxin')))['mode'], 'remote')
            await asyncio.sleep(0)

    async def test_screenshot_and_actions_use_remote_session_and_lock(self):
        session = self.session('qwen', {'input': False})
        session['mode'] = 'remote'
        page = session['page']
        page.screenshot = AsyncMock(return_value=b'jpeg-fixture')
        page.mouse = AsyncMock()
        page.keyboard = AsyncMock()
        frame = await auth.screenshot('fixture')
        self.assertEqual(base64.b64decode(frame['image'].split(',')[1]), b'jpeg-fixture')
        self.assertEqual((frame['width'], frame['height']), (1280, 900))
        page.screenshot.assert_awaited_once_with(type='jpeg', quality=70, full_page=False, timeout=10000)
        await auth.action('fixture', auth.ClickAction(action='click', x=1279, y=899))
        await auth.action('fixture', auth.TextAction(action='text', text='  fixture  '))
        await auth.action('fixture', auth.KeyAction(action='key', key='Enter'))
        page.mouse.click.assert_awaited_once_with(1279, 899)
        page.keyboard.insert_text.assert_awaited_once_with('  fixture  ')
        page.keyboard.press.assert_awaited_once_with('Enter')
        async with session['lock']:
            blocked = asyncio.create_task(auth.screenshot('fixture'))
            await asyncio.sleep(0)
            self.assertFalse(blocked.done())
        await blocked
        session['status'] = 'done'
        with self.assertRaises(auth.HTTPException) as error:
            await auth.action('fixture', auth.KeyAction(action='key', key='Enter'))
        self.assertEqual(error.exception.status_code, 409)

    async def test_local_and_missing_sessions_do_not_accept_remote_controls(self):
        self.session('qwen', {'input': False})
        for sid, expected in [('fixture', 409), ('missing', 404)]:
            with self.assertRaises(auth.HTTPException) as error:
                await auth.screenshot(sid)
            self.assertEqual(error.exception.status_code, expected)

    def test_remote_input_validation_rejects_out_of_bounds_and_extra_fields(self):
        adapter = TypeAdapter(auth.InputAction)
        for payload in [
            {'action': 'click', 'x': -1, 'y': 0},
            {'action': 'click', 'x': 1280, 'y': 0},
            {'action': 'click', 'x': 0, 'y': 900},
            {'action': 'click', 'x': 0.5, 'y': 0},
            {'action': 'text', 'text': ''},
            {'action': 'text', 'text': 'x' * 4097},
            {'action': 'key', 'key': 'Control+L'},
            {'action': 'key', 'key': 'Enter', 'text': 'extra'},
        ]:
            with self.assertRaises(ValidationError):
                adapter.validate_python(payload)
        # Exercise the discriminated body schema through FastAPI as well.
        app = FastAPI()
        app.include_router(auth.router)
        with TestClient(app) as client:
            self.assertEqual(client.post('/authorization/fixture/action', json={'action': 'click', 'x': 1280, 'y': 0}).status_code, 422)
            self.assertEqual(client.post('/authorization/missing/action', json={'action': 'key', 'key': 'Enter'}).status_code, 404)


if __name__ == '__main__':
    unittest.main()
