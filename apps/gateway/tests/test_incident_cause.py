import json
from pathlib import Path
import sys
import tempfile
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from incident_cause import annotate
from incident_context import review


class CauseTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path=Path(tmp.name)/'watch.jsonl'
        self.text=''.join(json.dumps(dict(source='SPECO_REPORT',reachable=True,
            utc='2026-12-20T'+t+'Z',channels={k:[state,'UNKNOWN'] for k in '23'}))+'\n'
            for t,state in [('22:42:37','ONLINE'),('22:43:08','NOT_LISTED'),
                            ('22:43:39','NOT_LISTED'),('22:44:11','ONLINE')])
        self.path.write_text(self.text)
        self.t='2026-12-20T22:43:08Z'
        self.pair=[('2',self.t,'PLANEJADA','Teste'),('3',self.t,'ACIDENTAL','Cabo extra')]

    def test_pair_and_persistence(self):
        annotate(self.path,self.pair,'lab')
        a,b=annotate(self.path)['incidents']
        self.assertEqual((a['operatorCause'],b['operatorCause']),('PLANEJADA','ACIDENTAL'))
        self.assertEqual(a['reasons'],['SHARED'])
        self.assertEqual(self.path.read_text(),self.text)

    def test_correct(self):
        annotate(self.path,self.pair,'lab')
        annotate(self.path,self.pair,'lab')
        a,b=annotate(self.path,[('2',self.t,'INDETERMINADA','Revisão')],'lab')['incidents']
        self.assertEqual(len(a['operatorHistory']),2)
        self.assertEqual(a['operatorHistory'][0]['cause'],'PLANEJADA')
        self.assertEqual(len(b['operatorHistory']),1)

    def test_atomic(self):
        with self.assertRaises(ValueError):
            annotate(self.path,self.pair+[('9',self.t,'CABO','X')])
        self.assertIsNone(annotate(self.path)['incidents'][0]['operatorCause'])

    def test_original(self):
        annotate(self.path,self.pair,'lab')
        review(self.path,('2',self.t))
        e=annotate(self.path)['incidents'][0]
        self.assertEqual(e['reasons'],['TEST'])
        self.assertEqual(e['operatorHistory'][0]['automaticAtReview']['reasons'],['SHARED'])

    def test_timezone(self):
        e=annotate(self.path,[('2','2026-12-20T17:43:08-05:00','PLANEJADA','Teste')])['incidents'][0]
        self.assertEqual(e['operatorCause'],'PLANEJADA')

    def test_no_cause_without_evidence(self):
        with self.assertRaises(ValueError):
            annotate(self.path,[('2',self.t,'REDE',' ')])

    def test_separate_session(self):
        annotate(self.path,self.pair,'lab')
        p=self.path.with_name('other.jsonl')
        p.write_text(self.text)
        self.assertIsNone(annotate(p)['incidents'][0]['operatorCause'])
