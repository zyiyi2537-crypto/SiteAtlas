"""Internal static report renderer; no URLs, scripts, sessions or external resources."""
import asyncio
import os
import secrets
from typing import Literal

from fastapi import APIRouter, Header, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from playwright.async_api import async_playwright

router = APIRouter(prefix='/internal/reports', tags=['internal-report-rendering'])
_lock = asyncio.Lock()


class RenderInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    html: str = Field(min_length=1, max_length=4_000_000)


@router.post('/png')
async def render_png(payload: RenderInput, authorization: str = Header(default='')):
    return await _render_report(payload, authorization, 'png')


@router.post('/pdf')
async def render_pdf(payload: RenderInput, authorization: str = Header(default='')):
    return await _render_report(payload, authorization, 'pdf')


async def _render_report(payload: RenderInput, authorization: str, export_format: Literal['png', 'pdf']):
    token = os.environ.get('MONITOR_ADMIN_TOKEN', '')
    if not token or not secrets.compare_digest(authorization, 'Bearer ' + token):
        raise HTTPException(401, '内部报告鉴权失败')
    if _lock.locked():
        raise HTTPException(429, '有报告正在生成，请稍后重试')
    async with _lock:
        try:
            return await asyncio.wait_for(_render(payload.html, export_format), timeout=90)
        except (TimeoutError, asyncio.TimeoutError):
            raise HTTPException(504, '报告生成超时，请稍后重试') from None


async def _render(html: str, export_format: Literal['png', 'pdf']):
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True, args=['--no-sandbox', '--disable-dev-shm-usage'])
        try:
            context = await browser.new_context(viewport={'width': 1200, 'height': 1000},
                                                device_scale_factor=1.5, java_script_enabled=False,
                                                service_workers='block')
            await context.route('**/*', lambda route: route.abort())
            page = await context.new_page()
            if export_format == 'pdf':
                await page.emulate_media(media='print')
            await page.set_content(html, wait_until='load', timeout=15000)
            await page.evaluate('document.fonts.ready')
            headers = {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}
            if export_format == 'pdf':
                pdf = await page.pdf(format='A4', prefer_css_page_size=True, print_background=True, tagged=True)
                return Response(pdf, media_type='application/pdf', headers=headers)

            size = await page.evaluate('({width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight})')
            if size['width'] > 1200 or size['height'] > 60000:
                raise HTTPException(422, '报告内容超出长图范围，请缩小报告区间后重试')
            # Very long reports stay below 72 million pixels and 65535px height.
            png = await page.screenshot(type='png', full_page=True, timeout=60000, animations='disabled',
                                        scale='css' if size['height'] > 25000 else 'device')
            return Response(png, media_type='image/png', headers=headers)
        finally:
            await browser.close()
