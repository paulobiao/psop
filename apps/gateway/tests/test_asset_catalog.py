import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from asset_inventory import normalize, snapshot


class CatalogTests(unittest.TestCase):
    def test_lab(self):
        data = snapshot(dict(recorder=dict(model='N8NRL'),
            channels=[dict(model=m, manufacturerReported='ONVIF') for m in
                      ['DS-2CD2122FWD-IS','DS-2CD2123G0-I','DS-2CD2122FWD-IS']],
            storage=dict(disks=[dict(model='ST1000LM035-1RK172')])), None)
        self.assertEqual(data['recorder']['manufacturer'], 'Speco Technologies')
        self.assertEqual(data['disks'][0]['manufacturer'], 'Seagate')
        self.assertEqual(len(data['channels']), 3)
        for camera in data['channels']:
            self.assertEqual(camera['manufacturerRaw'], 'ONVIF')
            self.assertEqual(camera['manufacturer'], 'Hikvision')
            self.assertEqual(camera['manufacturerSource'], 'INFERRED_FROM_MODEL')
            self.assertEqual(normalize(camera), camera)

    def test_unknown(self):
        self.assertIsNone(normalize(dict(manufacturer='onvif',model='DS-2CD'))['manufacturer'])

    def test_preserve_report(self):
        self.assertEqual(normalize(dict(manufacturer='OEM', model='N8NRL'))['manufacturer'], 'OEM')
