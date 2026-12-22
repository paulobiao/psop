import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from channel_history import History
import asset_inventory


class HistoryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.h = History(Path(tmp.name))

    def read(self, online=True, **kwargs):
        data = dict(observedAtEpoch=100, recorderReachable=True, statusSourceAvailable=True,
                    channels=[dict(channelNumber=1, serial='private', online=online,
                                   recordingAvailability='AVAILABLE')])
        return self.h.record(dict(data, **kwargs))

    def test_recovery(self):
        self.read()
        self.assertEqual(self.read()['changes'], [])
        self.assertEqual(self.read(False)['channels'][1], ['OFFLINE','AVAILABLE'])
        self.assertEqual(self.read()['changes'][0]['before'][0], 'OFFLINE')
        text = Path(self.h.path).read_text()
        self.assertEqual(len(text.splitlines()), 4)
        self.assertNotIn('private', text)

    def test_missing(self):
        self.read()
        self.assertEqual(self.read(channels=[])['channels'][1][0], 'NOT_LISTED')
        self.assertEqual(self.read(channels=[], coreSourcesFailed=['queryDevList'])['channels'][1][0], 'UNKNOWN')

    def test_no_status(self):
        self.assertEqual(self.read(False, statusSourceAvailable=False)['channels'][1][0], 'UNKNOWN')

    def test_unreachable(self):
        self.read()
        self.assertEqual(self.read(channels=[], recorderReachable=False)['channels'][1], ['UNKNOWN','UNKNOWN'])

    @patch('asset_inventory.subprocess.check_output', return_value='')
    @patch('asset_inventory.os.path.expanduser')
    def test_single(self, home, arp):
        home.return_value = str(Path(self.h.path).parent)
        self.assertEqual(asset_inventory.save_inventory(dict(recorderReachable=True)),0)
