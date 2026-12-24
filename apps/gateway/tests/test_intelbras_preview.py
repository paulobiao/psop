import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from intelbras_preview import ENDPOINTS, IntelbrasAuthError, preview
from test_intelbras_cgi import FIXTURE

BY_PATH = {path: FIXTURE[name] for name, path in ENDPOINTS.items()
           if name in FIXTURE}


class IntelbrasPreviewTests(unittest.TestCase):
    def setUp(self):
        self.req = dict(siteId='site', host='192.168.0.20', port=80,
                        username='reader', password='private-marker')
        self.config = {'PSOP_INTELBRAS_HOST': '192.168.0.20',
                       'PSOP_DISCOVERY_SITE_ID': 'site'}
        self.guard = tempfile.mkdtemp()
        self.calls = []

    def transport(self, overrides=None):
        def fetch(path):
            self.calls.append(path)
            if overrides and path in overrides:
                result = overrides[path]
                if isinstance(result, Exception):
                    raise result
                return result
            return 200, BY_PATH[path]
        return fetch

    def run_preview(self, **kw):
        return preview(self.req, self.config,
                       transport=kw.pop('transport', self.transport()),
                       guard_dir=self.guard, now=1_800_000_000, **kw)

    def test_discovers_identity_without_typed_serial(self):
        self.assertNotIn('serial', self.req)
        value = self.run_preview()
        report = value['report']
        self.assertFalse(value['existing'])
        self.assertEqual(report['source'], 'INTELBRAS_CGI_REPORT')
        self.assertTrue(report['reachable'])
        self.assertEqual(report['recorder']['serial'], 'ABC123456789')
        self.assertEqual(report['recorder']['host'], '192.168.0.20')
        self.assertEqual(len(report['channels']), 2)
        self.assertEqual(report['storageState'], 'REPORTED')
        self.assertNotIn('private-marker', json.dumps(value))

    def test_arbitrary_or_public_target_refused_before_any_request(self):
        for change in ({'host': '192.168.0.21'}, {'port': 81}):
            self.req.update(change)
            self.assertEqual(self.run_preview(), {'error': 'TARGET'})
            self.req.update(host='192.168.0.20', port=80)
        self.config['PSOP_INTELBRAS_HOST'] = '203.0.113.5'
        self.req['host'] = '203.0.113.5'
        self.assertEqual(self.run_preview(), {'error': 'TARGET'})
        self.assertEqual(self.calls, [])

    def test_site_binding(self):
        self.req['siteId'] = 'other'
        self.assertEqual(self.run_preview(), {'error': 'SITE'})
        self.assertEqual(self.calls, [])

    def test_login_failure_starts_cooldown_and_never_retries(self):
        failing = self.transport(
            {ENDPOINTS['magicBox.getSystemInfo']: IntelbrasAuthError()})
        self.assertEqual(self.run_preview(transport=failing),
                         {'error': 'LOGIN'})
        calls = len(self.calls)
        self.assertEqual(self.run_preview(), {'error': 'LOCKED'})
        self.assertEqual(len(self.calls), calls)  # no second attempt sent

    def test_locked_account_maps_to_locked(self):
        failing = self.transport(
            {ENDPOINTS['magicBox.getSystemInfo']:
             IntelbrasAuthError(locked=True)})
        self.assertEqual(self.run_preview(transport=failing),
                         {'error': 'LOCKED'})

    def test_missing_storage_is_unknown_not_empty(self):
        value = self.run_preview(transport=self.transport(
            {ENDPOINTS['storageDevice.getDeviceAllInfo']: (404, '')}))
        self.assertEqual(value['report']['storageState'], 'UNKNOWN')
        self.assertEqual(value['report']['disks'], [])

    def test_core_failure_or_missing_serial_is_incomplete(self):
        value = self.run_preview(transport=self.transport(
            {ENDPOINTS['configManager.ChannelTitle']: (500, '')}))
        self.assertEqual(value, {'error': 'INCOMPLETE'})
        no_serial = dict(BY_PATH)
        path = ENDPOINTS['magicBox.getSystemInfo']
        value = self.run_preview(transport=self.transport(
            {path: (200, 'deviceType=MHDX-0000\n')}))
        self.assertEqual(value, {'error': 'INCOMPLETE'})


if __name__ == '__main__':
    unittest.main()
