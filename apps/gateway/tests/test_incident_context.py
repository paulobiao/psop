import json
import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from incident_context import review


class Context(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)/'watch.jsonl'
        self.t = '2026-12-20T22:58:56Z'
        self.data = ''.join(json.dumps(dict(utc='2026-12-20T'+t+'Z',source='SPECO_REPORT',
            reachable=True,channels={k:[state,'UNKNOWN'] for k in '23'}))+'\n'
            for t,state in [('22:58:25','ONLINE'),('22:58:56','NOT_LISTED'),
                            ('22:59:27','NOT_LISTED'),('22:59:59','NOT_LISTED'),
                            ('23:00:32','NOT_LISTED'),('23:01:06','ONLINE')])
        self.path.write_text(self.data)

    def test_scope(self):
        r=review(self.path,('3',self.t))
        self.assertEqual(r['contexts']['unclassified'],1)
        self.assertEqual(r['incidents'][1]['sameSampleChannels'],['2'])
        self.assertEqual(r['incidents'][1]['observedSeconds'],130)
        self.assertEqual(self.path.read_text(), self.data)

    def test_repeat(self):
        for _ in range(2):
            review(self.path,('3',self.t))
        self.assertEqual(len(json.loads(Path(str(self.path)+'.context.json').read_text())),1)
        self.assertEqual(review(self.path)['contexts']['confirmedTests'],1)

    def test_invalid(self):
        for pair in [('1',self.t),('3',self.t[:-1]),('3',self.t.replace('56','57'))]:
            with self.assertRaises(ValueError):
                review(self.path,pair)

    def test_window(self):
        review(self.path,window=('2','2026-12-20T17:58:00-05:00',self.t))
        r=review(self.path,window=('3',self.t,'2026-12-20T23:00:00Z'))
        self.assertEqual(r['contexts']['maintenanceWindow'],1)
        self.assertEqual(r['incidents'][0]['context'],'unclassified')
        self.assertEqual(r['incidents'][1]['cause'],'UNDETERMINED')

    def test_separate_files(self):
        review(self.path,('3',self.t))
        other=self.path.with_name('other.jsonl')
        other.write_text(self.data)
        self.assertEqual(review(other)['contexts']['confirmedTests'],0)
