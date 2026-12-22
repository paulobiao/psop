from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from incident_report import analyze


def sample(t, online='123', missing='NOT_LISTED', reachable=True):
    return json.dumps(dict(source='SPECO_REPORT',utc=datetime.fromtimestamp(t,timezone.utc).isoformat(),
        reachable=reachable,channels={k:['ONLINE','AVAILABLE'] if k in online else
                                     [missing,'UNKNOWN'] for k in '123'}))


class TestReports(unittest.TestCase):
    def test_first_session(self):
        times = [0,31,63,94,125,157,188,219,250,283,314,346,377,408]
        series = '123 123 123 1 1 12 12 1 1 13 13 13 1 1'.split()
        r = analyze(sample(t,c) for t,c in zip(times,series))
        self.assertEqual(r['simultaneous'][0]['channels'],['2','3'])
        self.assertEqual(len(r['simultaneous']),1)
        self.assertEqual(r['channels']['1']['losses'],0)
        for k in '23':
            s = r['channels'][k]
            self.assertEqual((s['losses'],s['returns'],s['repeated']),(2,1,True))
        self.assertEqual(sum(i['outcome']=='OPEN_AT_END' for i in r['incidents']),2)

    def test_lab03(self):
        r = analyze(sample(t,'12' if 125<=t<255 else '123') for t in
                    [0,31,63,94,125,156,188,221,255])
        self.assertEqual(len(r['incidents']),1)
        e = r['incidents'][0]
        self.assertEqual((e['channel'],e['observedSeconds'],e['absentSamples']),('3',130,4))

    def test_gap(self):
        for mid in [sample(60,reachable=False),sample(60,'12','UNKNOWN'),'bad',sample(30)]:
            r=analyze([sample(0),sample(30,'12'),mid,sample(90)])
            self.assertEqual(r['incidents'][0]['outcome'],'UNKNOWN_AFTER')
            self.assertEqual(r['channels']['3']['returns'],0)

    def test_pause(self):
        r=analyze([sample(0),sample(30,'12'),sample(240)])
        self.assertEqual(r['gaps'],1)
        self.assertNotIn('observedSeconds',r['incidents'][0])

    def test_initial_absence(self):
        r=analyze([sample(0,'12'),sample(30,'12','OFFLINE'),sample(60)])
        self.assertEqual(len(r['incidents']),1)
        self.assertEqual(r['channels']['3']['losses'],0)

    def test_mixed_evidence(self):
        r=analyze([sample(0),sample(30,'12'),sample(60,'12','OFFLINE'),sample(90)])
        self.assertEqual(r['incidents'][0]['states'],['NOT_LISTED','OFFLINE'])
        self.assertEqual(r['channels']['3']['losses'],1)
