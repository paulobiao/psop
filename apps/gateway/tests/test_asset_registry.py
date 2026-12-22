import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from channel_registry import update


class RegistryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)

    def read(self, t, nums='1', failed=(), device='NVR', **fields):
        return update(dict(observedAtEpoch=t, reachable=True, recorder=dict(serial=device),
            channels=[dict(channelNumber=int(n),online=True,**fields) for n in nums]),self.path,failed)

    def test_lab(self):
        times = [0,31,63,94,125,157,188,219,250,283,314,346,377,408]
        for t,nums in zip(times, '123 123 123 1 1 12 12 1 1 13 13 13 1 1'.split()):
            state = self.read(1000+t, nums, model='sample')
        rows = state['channels']
        self.assertEqual(rows['1']['losses'],0)
        for n in '23':
            self.assertEqual((rows[n]['losses'],rows[n]['returns']), (2,1))
            self.assertTrue(rows[n]['repeatedLoss'])
            self.assertEqual(rows[n]['lastKnown']['model'],'sample')
            self.assertEqual(rows[n]['status'],'NOT_LISTED')

    def test_metadata(self):
        self.read(1,name='A', ip='a')
        state = self.read(2,name='B', ip='b')
        self.assertEqual(state['events'][-1]['flags'],['name_CHANGED','ip_CHANGED'])
        self.assertEqual(state['channels']['1']['firstListed'],1)

    def test_serial(self):
        self.read(1,serial='a',model='old')
        state = self.read(2,serial='b')
        self.assertIn('SERIAL_CHANGED_REVIEW',state['events'][-1]['flags'])
        self.assertNotIn('model',state['channels']['1']['lastKnown'])

    def test_incomplete(self):
        self.read(1)
        for t,nums,failed in [(2,'', ['queryDevList']), (3,'11',[])]:
            row = self.read(t,nums,failed)['channels']['1']
            self.assertEqual((row['status'], row['losses']),('UNKNOWN',0))

    def test_scope(self):
        self.read(1)
        self.assertIsNone(self.read(2,device=None))
        self.assertEqual(self.read(2,'2',device='other')['channels'].keys(),{'2'})
        self.assertIsNone(self.read(1))
        self.assertEqual(self.read(300,'2')['channels']['1']['losses'],0)
