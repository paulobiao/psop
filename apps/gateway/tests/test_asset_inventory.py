import sys
import unittest
from pathlib import Path
from xml.etree.ElementTree import fromstring
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from asset_inventory import neighbors, snapshot
from speco_n8nrl import SpecoNRLClient


class InventoryTests(unittest.TestCase):
    def setUp(self):
        self.client = SpecoNRLClient('localhost')
        self.client._request = lambda *args: fromstring(
            '<r><content><serialNo>REC</serialNo><diskList><item id="1">'
            '<vendor>Maker</vendor><diskModel>M</diskModel><sn>DISK</sn>'
            '</item></diskList></content></r>')

    def test_local(self):
        self.client.local_inventory = True
        disk = self.client.query_storage()['disks'][0]
        self.assertEqual((disk['manufacturer'], disk['model'], disk['serial']), ('Maker','M','DISK'))
        self.assertEqual(self.client.query_basic_cfg()['serial'], 'REC')

    def test_normal_mode(self):
        self.assertNotIn('serial', self.client.query_storage()['disks'][0])
        self.assertNotIn('serial', self.client.query_basic_cfg())

    def test_missing_list(self):
        self.client._request = lambda *_: fromstring('<r/>')
        self.assertEqual(self.client.query_storage()['state'], 'UNKNOWN')

    def test_filter(self):
        self.assertNotIn('password', snapshot({'recorder': {'password':'secret'}}, None)['recorder'])

    def test_cache(self):
        line = '? (192.168.1.2) at 0:1:2:3:4:5 on en0\n'
        self.assertEqual(len(neighbors(line*2)), 1)
