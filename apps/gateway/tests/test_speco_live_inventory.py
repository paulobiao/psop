import json
import unittest
from unittest.mock import patch
from test_speco_watch_recovery import CapturingApi, reachable_result, MAPPING_EMPTY
import speco_n8nrl as adapter
from recorder_inventory import projection


class InventoryTests(unittest.TestCase):
    def setUp(self):
        self.data = reachable_result(observed=1700000000)
        self.data['channels'] = [dict(channelNumber=1, online=True, model='DS-2CD2122FWD-IS',
            channelId='private', serial='CAM-SERIAL-1', mac='aa:bb:cc:dd:ee:ff', name='private',
            password='private', ip='private', recordingAvailability='AVAILABLE')]
        self.data['storage']['disks'] = [dict(model='ST1000LM035-1RK172', sizeRaw=100,
            freeSpaceRaw=25, serial='DISK-SERIAL-1', id='private', status='read/write')]

    def test_only_heartbeat_needed(self):
        api = CapturingApi()
        adapter.run_psop_once(self.data, api, MAPPING_EMPTY)
        self.assertEqual(len(api.posts), 1)
        report = api.online_posts[0]['details']['recorderInventory']
        self.assertNotIn('private', json.dumps(report))
        self.assertEqual(report['channels'][0]['serialNumber'], 'CAM-SERIAL-1')
        self.assertEqual(report['channels'][0]['macAddress'], 'AA:BB:CC:DD:EE:FF')
        self.assertEqual(report['disks'][0]['serialNumber'], 'DISK-SERIAL-1')
        self.assertEqual(report['channels'][0]['manufacturer'], 'Hikvision')
        self.assertEqual(report['disks'][0]['manufacturerSource'], 'INFERRED_FROM_MODEL')

    def test_missing_sources_are_unknown(self):
        self.data['coreSourcesSucceeded'] = ['queryBasicCfg']
        report = projection(self.data)
        self.assertIsNone(report['channels'])
        self.assertIsNone(report['disks'])

    def test_empty_disk_is_explicit(self):
        self.data['storage'] = dict(state='NOT_INSTALLED', disks=[])
        self.assertEqual(projection(self.data)['disks'], [])
        self.data['storage']['state'] = 'UNKNOWN'
        self.assertIsNone(projection(self.data)['disks'])

    def test_ambiguous_channels_and_bad_metrics(self):
        self.data['channels'] *= 2
        self.data['storage']['disks'][0]['sizeRaw'] = float('nan')
        report = projection(self.data)
        self.assertIsNone(report['channels'])
        self.assertIsNone(report['disks'][0]['sizeRaw'])

    def test_unknown_connectivity(self):
        self.data['statusSourceAvailable'] = False
        self.assertIsNone(projection(self.data)['channels'][0]['online'])

    def test_recorder_only_cli(self):
        config = dict(PSOP_SPECO_HOST='test.invalid', PSOP_SPECO_USERNAME='test',
                      PSOP_SPECO_PASSWORD='dummy', PSOP_SPECO_RECORDER_DEVICE_ID='rec-1',
                      PSOP_API_URL='https://test.invalid', PSOP_SPECO_RECORDER_DEVICE_KEY='dummy')
        api = CapturingApi()
        with patch.object(adapter, '_load_simple_env', return_value=config), \
             patch.dict('os.environ', PSOP_SPECO_PASSWORD='dummy'), \
             patch('sys.argv', ['speco_n8nrl.py', '--once', '--recorder-only']), \
             patch.object(adapter, '_startup_login', return_value=None), \
             patch.object(adapter, '_collect_inventory', return_value=self.data), \
             patch.object(adapter, '_load_speco_map', side_effect=AssertionError), \
             patch.object(adapter, 'PsopRecorderApiClient', return_value=api), patch('builtins.print'):
            self.assertEqual(adapter.main(), 0)
        self.assertEqual(len(api.posts), 1)
        self.assertIn('recorderInventory', api.online_posts[0]['details'])
