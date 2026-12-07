import importlib.util
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch
from fastapi import FastAPI, Response
from fastapi.testclient import TestClient

PATH=Path(__file__).resolve().parents[1]/'services/browser-service/app/report_image.py'
spec=importlib.util.spec_from_file_location('isolated_report_image',PATH)
renderer=importlib.util.module_from_spec(spec);sys.modules[spec.name]=renderer;spec.loader.exec_module(renderer)


class RendererTests(unittest.TestCase):
    def test_internal_token_required_and_strict_html_only_input(self):
        app=FastAPI();app.include_router(renderer.router)
        with TestClient(app) as client,patch.dict(os.environ,{'MONITOR_ADMIN_TOKEN':'test-render-token'}),patch.object(renderer,'_render',new_callable=AsyncMock) as render:
            render.return_value=Response(b'png',media_type='image/png')
            url='/internal/reports/png';body={'html':'<p>静态报告</p>'}
            self.assertEqual(client.post(url,json=body).status_code,401)
            self.assertEqual(client.post(url,json=body,headers={'Authorization':'Bearer wrong'}).status_code,401)
            render.assert_not_called()
            headers={'Authorization':'Bearer test-render-token'}
            self.assertEqual(client.post(url,json=body,headers=headers).status_code,200)
            self.assertEqual(client.post(url,json={**body,'url':'http://evil'},headers=headers).status_code,422)
            self.assertEqual(client.post(url,json={'url':'http://evil'},headers=headers).status_code,422)


if __name__=='__main__':unittest.main()
