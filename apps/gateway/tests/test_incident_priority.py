import sys
from pathlib import Path
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from incident_priority import prioritize


def event(k='2', t='22:43:08', ctx='unclassified', outcome='RETURNED'):
    return dict(channel=k,firstAbsent='2026-12-20T'+t+'+00:00',lastOnlineBefore=True,
                context=ctx,outcome=outcome)


def check(*events):
    return prioritize(dict(incidents=list(events)))['incidents']


class PriorityTests(unittest.TestCase):
    def test_lab(self):
        r=check(event(),event('3'),event('2','22:45:13'),event('3','22:47:51'))
        self.assertEqual([e['reasons'] for e in r],[['SHARED'],['SHARED'],['REPEAT'],['REPEAT']])

    def test_control(self):
        r=check(event(ctx='confirmedTests'),event('3'),event('2','22:45:13'))
        self.assertEqual([e['priority'] for e in r],['INFORMATIVA','ROTINA','ROTINA'])

    def test_unresolved(self):
        for ctx in ['confirmedTests','maintenanceWindow','unclassified']:
            self.assertEqual(check(event(ctx=ctx,outcome='OPEN_AT_END'))[0]['priority'],'ALTA')

    def test_gap(self):
        self.assertEqual(check(event(ctx='confirmedTests',outcome='UNKNOWN_AFTER'))[0]['priority'],'REVISAR')

    def test_window(self):
        r=check(event(ctx='maintenanceWindow'),event(t='22:44:08'))
        self.assertEqual(r[1]['priority'],'ROTINA')

    def test_limit(self):
        for t,reason in [('22:53:08','REPEAT'),('22:53:09','SINGLE')]:
            self.assertIn(reason,check(event(),event(t=t))[1]['reasons'])
