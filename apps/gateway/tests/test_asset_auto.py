import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import speco_n8nrl as s
import asset_inventory as a


class AutoTests(unittest.TestCase):
    @patch('asset_inventory.subprocess.check_output', return_value='')
    def test_cycle(self, arp):
        with tempfile.TemporaryDirectory() as folder, patch.object(Path,'home',return_value=Path(folder)):
            c = Mock(local_inventory=False)
            for i in (1, 2):
                c.collect.return_value = dict(host='localhost',recorderReachable=True,
                    observedAtEpoch=i,recorder=dict(serial='REC-SERIAL-1'),
                    channels=[dict(manufacturer='ONVIF', model='DS-2CD2123G0-I',serial='CAM-SERIAL-1')],
                    storage=dict(disks=[dict(serial='DISK-SERIAL-1')]))
                # Identity persists for organization-scoped API delivery:
                # _collect_inventory no longer strips serials.
                collected = s._collect_inventory(c)
                self.assertEqual(collected['recorder']['serial'],'REC-SERIAL-1')
                self.assertEqual(collected['channels'][0]['serial'],'CAM-SERIAL-1')
                self.assertEqual(collected['storage']['disks'][0]['serial'],'DISK-SERIAL-1')
                self.assertFalse(c.local_inventory)
            files = list(Path(folder).rglob('*.json'))
            self.assertEqual(len(files),1)
            self.assertEqual(files[0].stat().st_mode & 0o777,0o600)
            report = json.loads(files[0].read_text())
            self.assertEqual(report['observedAtEpoch'],2)
            self.assertEqual(report['arpStatus'],'EMPTY')
            self.assertEqual(report['channels'][0]['manufacturer'],'Hikvision')
            self.assertEqual(report['recorder']['serial'],'REC-SERIAL-1')

    def test_outage(self):
        self.assertIsNone(a.update_latest(dict(recorderReachable=False),None))

    @patch('asset_inventory.subprocess.check_output', side_effect=OSError)
    def test_unavailable(self, arp):
        self.assertEqual(a.local_report({})['arpStatus'],'UNAVAILABLE')

    @patch('speco_n8nrl._startup_login',return_value=None)
    @patch('speco_n8nrl._collect_inventory',return_value={'recorderReachable':False})
    @patch.dict('os.environ',PSOP_SPECO_PASSWORD='dummy')
    def test_stop(self, collect, login):
        with patch.object(sys,'argv',['test','--inventory-watch','--host','localhost','--username','dummy']):
            self.assertEqual(s.main(),2)
            collect.assert_called_once()
