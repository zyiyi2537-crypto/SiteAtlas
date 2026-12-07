"""G-5 (PRD-SITEATLAS §6): replay screenshot archival.

The mirror already archived crawl-replay videos locally while the
screenshot (upstream field screenshot_url, a signed URL expiring with
the video URLs) was left to the remote link. These tests pin the
screenshot onto the exact video pattern: same replay-media/<brand>/<day>
directory (the file lands next to the video), same trusted hosts and
byte budgets, same per-snapshot archive status vocabulary, and the
signed URL is never stored or served.
"""
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services' / 'monitor-service'))
from monitor_service.unicorn import Upstream
from monitor_service.data_mirror import DataMirror, TZ

BRAND = '42662791-6c9c-45f3-a77d-a3d8fc46d3f2'
SNAPSHOT = '740c1804-e866-4965-b2b8-b1bf15589506'
HOST = 'unicorn-geo-crawls-prd.oss-cn-shanghai.aliyuncs.com'
TODAY = datetime.now(TZ).date()
DAY = TODAY.isoformat()
PNG = b'\x89PNG\r\n\x1a\nscreenshot-payload'
VIDEO = b'local-video-payload'


class FakeMediaServer:
    """Stands in for httpx.Client: dispatches streams to canned media
    responses by URL marker and records every URL actually requested."""

    def __init__(self, routes):
        self.routes = routes  # [(marker, status, content_type, body)]
        self.requested = []
        self.constructed = 0

    def __call__(self, *args, **kwargs):
        self.constructed += 1
        server = self
        client = MagicMock()

        def stream(method, url, headers=None):
            server.requested.append(url)
            for marker, status, content_type, body in server.routes:
                if marker in url:
                    response = MagicMock()
                    response.status_code = status
                    response.headers = {'content-type': content_type, 'content-length': str(len(body))}
                    response.iter_bytes.return_value = [body]

                    def raise_for_status(status=status, url=url):
                        if status >= 400:
                            request = httpx.Request('GET', url)
                            raise httpx.HTTPStatusError('media error', request=request, response=httpx.Response(status, request=request))

                    response.raise_for_status = raise_for_status
                    context = MagicMock()
                    context.__enter__.return_value = response
                    context.__exit__.return_value = False
                    return context
            raise AssertionError('Unexpected media URL ' + url)

        client.stream.side_effect = stream
        context = MagicMock()
        context.__enter__.return_value = client
        context.__exit__.return_value = False
        return context


class ScreenshotArchiveTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.u = Upstream(Path(self.tmp.name))
        self.u.mirror = DataMirror(self.u)
        self.m = self.u.mirror
        self.tenant = self.u.owner

    def media_dir(self):
        return self.u.db.parent / 'replay-media' / BRAND / DAY

    def payload(self, **snapshot_fields):
        snapshot = {'snapshot_id': SNAPSHOT, 'platform': 'doubao', 'raw_response': '回答原文'}
        snapshot.update(snapshot_fields)
        return {'date': DAY, 'topics': [{'topic_id': BRAND, 'snapshots': [snapshot]}]}

    def stored_snapshot(self):
        data = self.u.get(self.tenant, BRAND, 'replay:' + DAY)[0]
        return data['topics'][0]['snapshots'][0]

    def test_screenshot_archived_next_to_video_and_resolved_locally(self):
        server = FakeMediaServer([('clip.mp4', 200, 'video/mp4', VIDEO), ('shot.png', 200, 'image/png', PNG)])
        payload = self.payload(
            video_url=f'https://{HOST}/clip.mp4?signature=a',
            screenshot_url=f'https://{HOST}/shot.png?signature=b')
        with patch.object(self.u, 'request', return_value=payload), patch('monitor_service.data_mirror.httpx.Client', server):
            self.m.archive_replay(self.tenant, BRAND, DAY)
        snapshot = self.stored_snapshot()
        self.assertEqual(snapshot['video_archive_status'], 'saved')
        self.assertEqual(snapshot['screenshot_archive_status'], 'saved')
        self.assertEqual(snapshot['screenshot_archive_bytes'], len(PNG))
        self.assertEqual(snapshot['screenshot_archive_content_type'], 'image/png')
        self.assertNotIn('screenshot_url', snapshot)
        self.assertNotIn('video_url', snapshot)
        video_path = self.media_dir() / f'{SNAPSHOT}.mp4'
        shot_path = self.media_dir() / f'{SNAPSHOT}-screenshot.png'
        self.assertTrue(video_path.is_file())
        self.assertTrue(shot_path.is_file())
        self.assertEqual(shot_path.read_bytes(), PNG)
        resolved = self.m.replay_screenshot(self.tenant, BRAND, DAY, SNAPSHOT)
        self.assertIsNotNone(resolved)
        self.assertEqual(resolved[0], shot_path)
        self.assertEqual(resolved[1], 'image/png')
        # The read path exposes only the local archive status, never the URL.
        served = self.u.replay(self.tenant, BRAND, DAY)['data']['topics'][0]['snapshots'][0]
        self.assertEqual(served['screenshot_archive_status'], 'saved')
        self.assertNotIn('screenshot_url', served)

    def test_screenshot_failure_is_recorded_per_snapshot_and_sync_completes(self):
        def response(method, path, params=None, **kwargs):
            self.assertEqual(method, 'GET')
            if path.endswith('/topics'):
                return []
            if path.endswith('/crawl-replays'):
                return self.payload(screenshot_url=f'https://{HOST}/shot.png?signature=gone')
            if path.endswith('/trend'):
                return [{'date': DAY, 'platform': 'doubao', 'snapshot_count': 2}]
            if path.endswith('/rank-positions'):
                return []
            if path.endswith('/competitors'):
                return []
            if path.endswith('/sentiment-mentions'):
                return {'items': [], 'total': 0}
            if path.endswith('/sentiment-overview'):
                return {'by_platform': [], 'keyword_cloud': []}
            if path.endswith('/citations'):
                return []
            self.fail('Unexpected API ' + path)

        server = FakeMediaServer([('shot.png', 403, 'text/html', b'gone')])
        with patch.object(self.u, 'request', side_effect=response), patch('monitor_service.data_mirror.httpx.Client', server):
            errors = self.m.sync_brand(self.tenant, BRAND)
        # Like a failed video download, the failure is reported on the
        # snapshot's own archive status; the sync pass is not degraded
        # and every other dataset still lands.
        self.assertEqual(errors, [])
        snapshot = self.stored_snapshot()
        self.assertEqual(snapshot['screenshot_archive_status'], 'expired')
        self.assertFalse((self.media_dir() / f'{SNAPSHOT}-screenshot.png').exists())
        self.assertIsNone(self.m.replay_screenshot(self.tenant, BRAND, DAY, SNAPSHOT))
        history = self.u.get(self.tenant, BRAND, 'mirror:history')[0]
        self.assertIsNotNone(history)
        self.assertEqual(len(history['trend']), 1)
        self.assertEqual(self.u.get(self.tenant, BRAND, 'mirror:topics')[0], [])

    def test_screenshot_network_error_marks_unavailable_without_raising(self):
        snapshot = {'snapshot_id': SNAPSHOT, 'platform': 'doubao', 'screenshot_url': f'https://{HOST}/shot.png?signature=x'}

        def broken(*args, **kwargs):
            raise httpx.ConnectError('down', request=httpx.Request('GET', 'https://example.invalid'))

        with patch('monitor_service.data_mirror.httpx.Client', side_effect=broken):
            self.m._archive_screenshot(BRAND, DAY, snapshot)
        self.assertEqual(snapshot['screenshot_archive_status'], 'unavailable')
        self.assertFalse((self.media_dir() / f'{SNAPSHOT}-screenshot.png').exists())

    def test_second_sync_reuses_saved_screenshot_without_redownload(self):
        server = FakeMediaServer([('shot.png', 200, 'image/png', PNG)])
        payload = self.payload(screenshot_url=f'https://{HOST}/shot.png?signature=b')
        with patch.object(self.u, 'request', return_value=payload), patch('monitor_service.data_mirror.httpx.Client', server):
            self.m.archive_replay(self.tenant, BRAND, DAY)
            self.m.archive_replay(self.tenant, BRAND, DAY)
        files = sorted(p.name for p in self.media_dir().iterdir() if p.is_file())
        self.assertEqual(files, [f'{SNAPSHOT}-screenshot.png'])
        self.assertEqual(server.requested, [f'https://{HOST}/shot.png?signature=b'])
        self.assertEqual(self.stored_snapshot()['screenshot_archive_status'], 'saved')

    def test_screenshot_from_untrusted_host_is_rejected(self):
        server = FakeMediaServer([])
        snapshot = {'snapshot_id': SNAPSHOT, 'platform': 'doubao', 'screenshot_url': 'https://evil.example.com/shot.png'}
        with patch('monitor_service.data_mirror.httpx.Client', server):
            self.m._archive_screenshot(BRAND, DAY, snapshot)
        self.assertEqual(snapshot['screenshot_archive_status'], 'untrusted')
        self.assertEqual(server.constructed, 0)
        self.assertFalse((self.media_dir() / f'{SNAPSHOT}-screenshot.png').exists())

    def test_replay_response_marks_expired_legacy_screenshot_and_never_exposes_it(self):
        expired = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
        self.u.put(self.tenant, BRAND, 'replay:' + DAY, {'topics': [{'topic_id': BRAND, 'snapshots': [{'snapshot_id': SNAPSHOT, 'platform': 'doubao', 'screenshot_url': 'https://expired.invalid/signed', 'evidence_expires_at': expired}]}]})
        result = self.u.replay(self.tenant, BRAND, DAY)['data']['topics'][0]['snapshots'][0]
        self.assertEqual(result['screenshot_archive_status'], 'expired')
        self.assertNotIn('screenshot_url', result)


if __name__ == '__main__':
    unittest.main()
