"""Local operator annotations. No changes to telemetry, context or priorities."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import getpass
import json
import os
from pathlib import Path
import sqlite3

from incident_context import review, utc
from incident_priority import prioritize

CAUSES = ('PLANEJADA', 'ACIDENTAL', 'CABO', 'ALIMENTACAO', 'REDE',
          'EQUIPAMENTO', 'OUTRA', 'INDETERMINADA')


def annotate(session, changes=(), operator=None):
    path = Path(session).resolve(strict=True)
    report = prioritize(review(path))
    events = {(e['channel'], e['firstAbsent']):e for e in report['incidents']}
    pending = {}
    for channel, when, cause, evidence in changes:
        key = (channel, utc(when))
        if key not in events or key in pending:
            raise ValueError('Incidente inexistente ou repetido no lote')
        if cause not in CAUSES or not evidence.strip() or len(evidence)>500:
            raise ValueError('Informe causa válida e justificativa de 1 a 500 caracteres')
        pending[key] = (cause, evidence.strip())
    db = path.with_name(path.name + '.causes.sqlite3')
    if pending:
        actor = (operator or getpass.getuser()).strip()
        if not actor:
            raise ValueError('Operador ausente')
        try:
            os.close(os.open(db, os.O_CREAT | os.O_WRONLY | os.O_EXCL, 0o600))
        except FileExistsError:
            pass
    for e in events.values():
        e.update(operatorHistory=[], operatorCause=None)
    if db.exists():
        with closing(sqlite3.connect(db)) as con, con:
            if pending:
                con.execute('BEGIN IMMEDIATE')
                con.execute("""CREATE TABLE IF NOT EXISTS revisions (
                    id INTEGER PRIMARY KEY, channel TEXT, event_time TEXT,
                    cause TEXT, evidence TEXT, actor TEXT, recorded TEXT, automatic TEXT)""")
            for key, (cause, evidence) in pending.items():
                previous = con.execute("""SELECT cause,evidence,actor FROM revisions
                    WHERE channel=? AND event_time=? ORDER BY id DESC LIMIT 1""",key).fetchone()
                if previous == (cause,evidence,actor):
                    continue
                e = events[key]
                frozen = {k:e[k] for k in ('priority','reasons','context','outcome','cause','actions')}
                con.execute("""INSERT INTO revisions(channel,event_time,cause,evidence,actor,recorded,automatic)
                    VALUES(?,?,?,?,?,?,?)""", (*key,cause,evidence,actor,
                    datetime.now(timezone.utc).isoformat(),json.dumps(frozen)))
            for i,k,t,c,n,a,d,auto in con.execute('SELECT * FROM revisions ORDER BY id'):
                if (k,t) not in events:
                    raise ValueError('Histórico e anotações divergentes. Confira a sessão.')
                e = events[k,t]
                e['operatorHistory'].append(dict(id=i, cause=c, evidence=n, operator=a,
                    recordedAt=d, automaticAtReview=json.loads(auto)))
                e['operatorCause'] = c
    return report


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('session',type=Path)
    p.add_argument('--mark',action='append',nargs=4,default=[],
                   metavar=('CH','UTC','CAUSE','EVIDENCE'), help=', '.join(CAUSES))
    p.add_argument('--json', action='store_true')
    p.add_argument('--history', action='store_true')
    args = p.parse_args()
    try:
        report = annotate(args.session, args.mark)
    except (OSError,ValueError,sqlite3.Error) as exc:
        p.error(str(exc))
    if args.json:
        print(json.dumps(report))
        return
    for e in report['incidents']:
        rows = e['operatorHistory']
        print(e['firstAbsent'], 'CH'+e['channel'], e['priority'], '+'.join(e['reasons']),
              'operador='+(e['operatorCause'] or 'SEM_MARCACAO'), 'revisoes='+str(len(rows)))
        if args.history:
            for row in rows:
                print(row['recordedAt'],row['cause'],row['evidence'],
                      'original=',row['automaticAtReview']['reasons'])


if __name__ == '__main__':
    main()
