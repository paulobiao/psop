import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import camera_identity as ci
from channel_registry import update
from asset_inventory import snapshot


def channel(n):
    return dict(channelNumber=n,channelId=str(n),online=True,model='DS-A',poePortReported=59100+n)


def xml(serial):
    return f'''<DeviceInfo xmlns="urn:test"><model>DS-A</model><serialNumber>{serial}</serialNumber>
    <manufacturer>Hikvision</manufacturer><macAddress>02:01:02:03:04:05</macAddress>
    <firmwareVersion>v1</firmwareVersion></DeviceInfo>'''.encode()


class CameraTests(unittest.TestCase):
    def test_physical(self):
        with tempfile.TemporaryDirectory() as tmp:
            for index, serial in enumerate(['serialA','serialA','serialB'],1):
                c = channel(1)
                provider = ci.HikvisionIsapiProvider(fetcher=lambda *_:xml(serial))
                ci.read([c],'localhost',ci.DeviceCredential('lab','dummy'),provider)
                self.assertEqual(c['mac'],'02:01:02:03:04:05')
                self.assertEqual(c['cameraMaker'],'Hikvision')
                self.assertEqual(c['firmware'],'v1')
                data = dict(recorderReachable=True,recorder=dict(serial='rec'),
                            observedAtEpoch=index,channels=[c])
                state = update(snapshot(data,None),Path(tmp))
                self.assertEqual(len(state['events']), 2 if index==3 else 1)
            self.assertIn('SERIAL_CHANGED_REVIEW',state['events'][-1]['flags'])
            self.assertNotIn('serialB',str(state))

    def test_preflight(self):
        with patch('camera_identity.read') as read:
            ci.run(dict(recorderReachable=True,channels=[channel(1)]),'localhost',80,False)
            read.assert_not_called()

    def test_duplicate_port(self):
        self.assertFalse(ci.plan(dict(channels=[channel(1),channel(1)]),80))

    def test_missing_port(self):
        c = channel(1)
        del c['poePortReported']
        self.assertFalse(ci.plan(dict(channels=[c]),80))

    def test_duplicate_serial(self):
        rows = [channel(1),channel(2)]
        ci.read(rows,'localhost',ci.DeviceCredential('lab','dummy'),
                ci.HikvisionIsapiProvider(fetcher=lambda *_:xml('duplicate')))
        self.assertTrue(all('serial' not in c for c in rows))

    def test_stop(self):
        provider = Mock()
        provider.enrich.return_value.status = 'AUTH_FAILED'
        ci.read([channel(1),channel(2)],'localhost',None,provider)
        provider.enrich.assert_called_once()

    def test_private(self):
        from child_device_discovery import DeviceEnrichmentResult
        info = DeviceEnrichmentResult('test','ENRICHED',serial='private',mac='secret')
        self.assertNotIn('private',str(info.public_dict()))
        self.assertNotIn('secret',str(info.public_dict()))
