"""Deadline is opt-in: existing planner calls retain their timeout behavior."""
import io
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from model_client import chat_content


class ModelDeadlineTests(unittest.TestCase):
    def test_expired_deadline_stops_before_network(self):
        with patch('model_client.time.monotonic', return_value=20), patch('model_client.urlopen') as call:
            with self.assertRaisesRegex(ValueError, '总时间上限'):
                chat_content(base_url='https://model.example/v1', api_key='key', model='m', messages=[], deadline=10)
        call.assert_not_called()

    def test_retry_recomputes_remaining_time(self):
        errors = [HTTPError('https://model.example/v1', 503, 'busy', {}, io.BytesIO(b'{}'))] * 2
        with patch('model_client.time.monotonic', side_effect=[10, 15, 21]), patch('model_client.time.sleep'), patch('model_client.urlopen', side_effect=errors) as call:
            with self.assertRaisesRegex(ValueError, '总时间上限'):
                chat_content(base_url='https://model.example/v1', api_key='key', model='m', messages=[], deadline=20, timeout=90)
        self.assertEqual([c.kwargs['timeout'] for c in call.call_args_list], [10, 5])


if __name__ == '__main__': unittest.main()
