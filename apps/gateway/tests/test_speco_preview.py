import json
import unittest
from unittest.mock import patch
from speco_preview import preview, SpecoLoginError


class PreviewTests(unittest.TestCase):
    def setUp(self):
        self.req = dict(siteId='site', recorders=['id'], serial='Lab01', port=80,
                        username='reader', password='private-marker')
        self.config = {'PSOP_SPECO_HOST': '192.168.0.10'}
        mock = patch('speco_preview.SpecoNRLClient')
        self.client = mock.start().return_value
        self.addCleanup(mock.stop)
        self.data = dict(coreSourcesSucceeded=['queryBasicCfg', 'queryDevList'],
                         recorderReachable=True, observedAtEpoch=123,
                         recorder=dict(serial='LAB01', password='private-marker'),
                         channels=[dict(channelNumber=1)], storage=dict(state='NOT_INSTALLED'))
        self.client.collect.return_value = self.data

    def test_existing_and_filtered(self):
        value = preview(self.req, self.config, 'id')
        self.assertTrue(value['existing'])
        self.assertNotIn('private-marker', json.dumps(value))
        self.assertEqual(value['report']['storageState'], 'UNKNOWN')
        self.client.login.assert_called_once_with('reader', 'private-marker')

    def test_new_site(self):
        self.config['PSOP_DISCOVERY_SITE_ID'] = 'site'
        self.data['coreSourcesSucceeded'].append('queryStorageDevInfo')
        result = preview(self.req, self.config, None)
        self.assertFalse(result['existing'])
        self.assertEqual(result['report']['storageState'], 'NOT_INSTALLED')

    def test_no_cross_site_or_other_port(self):
        for target in ('other', None):
            self.assertEqual(preview(self.req, self.config, target), {'error': 'SITE'})
        self.req['port'] = 81
        self.assertEqual(preview(self.req, self.config, 'id'), {'error': 'TARGET'})
        self.client.login.assert_not_called()

    def test_serial_disagreement(self):
        self.req['serial'] = 'other'
        self.assertEqual(preview(self.req, self.config, 'id'), {'error': 'SERIAL'})

    def test_no_retry(self):
        self.client.login.side_effect = SpecoLoginError('private-marker', locked=True)
        self.assertEqual(preview(self.req, self.config, 'id'), {'error': 'LOCKED'})
        self.client.login.assert_called_once()
        self.client.collect.assert_not_called()

    def test_unavailable_channel_query(self):
        self.data['coreSourcesSucceeded'].remove('queryDevList')
        self.assertEqual(preview(self.req, self.config, 'id'), {'error': 'INCOMPLETE'})
