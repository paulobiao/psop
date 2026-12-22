import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import speco_n8nrl as s


class GuardTests(unittest.TestCase):
    def test_restart(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(s.time, 'time') as clock:
            clock.return_value = 1000
            client = s.SpecoNRLClient('localhost')
            client.guard_dir = Path(folder)
            client._login_once = Mock(side_effect=s.SpecoLoginError(
                'locked', locked=True, remaining_time_seconds=98))
            with self.assertRaises(s.SpecoLoginError):
                client.login('test','dummy')
            other = s.SpecoNRLClient('localhost')
            other.guard_dir = Path(folder)
            other._login_once = Mock(return_value='ok')
            clock.return_value = 1097
            with self.assertRaises(s.SpecoLoginError) as err:
                other.login('test','dummy')
            self.assertEqual(err.exception.remaining_time_seconds, 1)
            other._login_once.assert_not_called()
            clock.return_value = 1098
            self.assertEqual(other.login('test','dummy'), 'ok')

    def test_watch_stops(self):
        api, client, sleep = Mock(), Mock(), Mock()
        client.login.side_effect = s.SpecoLoginError('rejected')
        result = s.run_watch_loop(client, api, {}, recorder_host='localhost',
            local_env={}, timeout=1, credentials=('test','dummy'), interval=5,
            collect_fn=Mock(return_value={'status':'UNREACHABLE','recorderReachable':False}),
            sleep_fn=sleep, log_fn=Mock(), max_ticks=2)
        self.assertEqual(result, 5)
        client.login.assert_called_once()
        sleep.assert_not_called()
        self.assertFalse(api.mock_calls)
