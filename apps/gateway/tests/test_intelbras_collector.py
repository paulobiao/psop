import ipaddress
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from intelbras_collector import (CollectorError, build_observations,
                                 build_telemetry, collect_once, load_config)
from intelbras_preview import ENDPOINTS, IntelbrasAuthError, preview
from mock_intelbras_dvr import serve
from test_intelbras_cgi import FIXTURE

BY_PATH = {path: FIXTURE[name] for name, path in ENDPOINTS.items()
           if name in FIXTURE}
BASE_ENV = {
    'PSOP_INTELBRAS_HOST': '192.168.0.20',
    'PSOP_INTELBRAS_USERNAME': 'reader',
    'PSOP_INTELBRAS_PASSWORD': 'private-marker',
    'PSOP_API_URL': 'https://api.example.invalid',
    'PSOP_RECORDER_DEVICE_ID': 'device-1',
    'PSOP_RECORDER_DEVICE_KEY': 'key-marker',
    'PSOP_CHANNEL_MAP': '{"1": "cam-1"}',
}


class CollectorTests(unittest.TestCase):
    def setUp(self):
        self.config = load_config(dict(BASE_ENV))
        self.guard = tempfile.mkdtemp()
        self.sent = []

    def sender(self, path, payload):
        self.sent.append((path, payload))
        return {}

    def transport(self, overrides=None):
        def fetch(path):
            if overrides and path in overrides:
                result = overrides[path]
                if isinstance(result, Exception):
                    raise result
                return result
            return 200, BY_PATH[path]
        return fetch

    def run_cycle(self, **kw):
        return collect_once(self.config, sender=self.sender,
                            guard_dir=self.guard, now=1_800_000_000, **kw)

    def test_cycle_sends_identity_telemetry_and_mapped_observation(self):
        summary = self.run_cycle(transport=self.transport())
        self.assertEqual(summary['status'], 'online')
        self.assertEqual(summary['observationsSent'], 1)
        self.assertEqual(summary['unmappedChannels'], 1)
        telemetry = self.sent[0][1]
        self.assertEqual(telemetry['serialNumber'], 'ABC123456789')
        self.assertEqual(telemetry['manufacturerSource'], 'RECORDER_REPORT')
        inventory = telemetry['details']['recorderInventory']
        self.assertEqual(inventory['schema'], 'psop.recorder.v1')
        self.assertEqual(inventory['disks'][0]['sizeRaw'], 1000204886016)
        observation = self.sent[1][1]['observations'][0]
        self.assertEqual(observation['status'], 'unknown')  # config != live
        self.assertEqual(observation['serialNumber'], 'CAM987654321')
        self.assertNotIn('private-marker', json.dumps(summary))
        self.assertNotIn('ABC123456789', json.dumps(summary))

    def test_missing_storage_is_unknown_and_partial(self):
        summary = self.run_cycle(transport=self.transport(
            {ENDPOINTS['storageDevice.getDeviceAllInfo']: (404, '')}))
        self.assertEqual(summary['collectionState'], 'PARTIAL')
        self.assertEqual(summary['storageState'], 'UNKNOWN')
        telemetry = self.sent[0][1]
        self.assertEqual(telemetry['capabilities']['storage']['state'],
                         'UNKNOWN')
        self.assertIsNone(
            telemetry['details']['recorderInventory']['disks'])
        self.assertNotIn('diskCount', telemetry['details'])

    def test_login_failure_reports_unverified_and_cools_down(self):
        failing = self.transport(
            {ENDPOINTS['magicBox.getSystemInfo']: IntelbrasAuthError()})
        summary = self.run_cycle(transport=failing)
        self.assertEqual(summary['status'], 'identity_unverified')
        self.assertEqual(self.sent[0][1]['status'], 'identity_unverified')
        summary = self.run_cycle(transport=self.transport())
        self.assertEqual(summary['error'], 'LOCKED')  # no retry in cooldown

    def test_unreachable_never_claims_online(self):
        summary = self.run_cycle(
            transport=self.transport({p: (0, '') for p in BY_PATH}))
        self.assertEqual(summary['status'], 'unreachable')
        self.assertEqual(self.sent[0][1]['collectionState'], 'FAILED')

    def test_config_requires_https_off_loopback_and_private_dvr(self):
        with self.assertRaises(Exception):
            load_config({**BASE_ENV,
                         'PSOP_API_URL': 'http://api.example.invalid'})
        load_config({**BASE_ENV, 'PSOP_API_URL': 'http://127.0.0.1:3100'})
        with self.assertRaises(CollectorError):
            load_config({**BASE_ENV, 'PSOP_INTELBRAS_HOST': '203.0.113.5'})
        load_config({**BASE_ENV, 'PSOP_INTELBRAS_HOST': '127.0.0.1'})


class MockDvrTests(unittest.TestCase):
    def run_mock(self, storage=True, password='mock-password'):
        server = serve(port=0, storage=storage)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        port = server.server_address[1]
        config = {'PSOP_INTELBRAS_HOST': '127.0.0.1',
                  'PSOP_INTELBRAS_PORT': str(port),
                  'PSOP_DISCOVERY_SITE_ID': 'site'}
        req = dict(siteId='site', host='127.0.0.1', port=port,
                   username='mock-reader', password=password)
        return preview(req, config, guard_dir=tempfile.mkdtemp())

    def test_preview_discovers_synthetic_mock_over_loopback(self):
        value = self.run_mock()
        report = value['report']
        self.assertEqual(report['recorder']['serial'], 'MOCK123456789')
        self.assertEqual(report['recorder']['model'], 'MHDX-MOCK')
        self.assertEqual(len(report['channels']), 4)
        self.assertEqual(report['storageState'], 'REPORTED')
        self.assertEqual(report['disks'][0]['serial'], 'MOCKDISK00001')

    def test_mock_no_storage_and_wrong_password(self):
        value = self.run_mock(storage=False)
        self.assertEqual(value['report']['storageState'], 'UNKNOWN')
        self.assertEqual(self.run_mock(password='wrong'), {'error': 'LOGIN'})

    def test_collector_cycle_against_mock_http(self):
        server = serve(port=0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        config = load_config({**BASE_ENV, 'PSOP_INTELBRAS_HOST': '127.0.0.1',
                              'PSOP_INTELBRAS_PORT':
                              str(server.server_address[1]),
                              'PSOP_INTELBRAS_USERNAME': 'mock-reader',
                              'PSOP_INTELBRAS_PASSWORD': 'mock-password',
                              'PSOP_CHANNEL_MAP': '{}'})
        sent = []
        summary = collect_once(
            config, sender=lambda p, b: sent.append((p, b)) or {},
            guard_dir=tempfile.mkdtemp(), now=1_800_000_000)
        self.assertEqual(summary['status'], 'online')
        self.assertEqual(summary['channels'], 4)
        self.assertEqual(sent[0][1]['serialNumber'], 'MOCK123456789')

    def test_mock_refuses_non_loopback_bind(self):
        with self.assertRaises(ValueError):
            serve(host='192.168.0.20', port=0)


if __name__ == '__main__':
    unittest.main()
