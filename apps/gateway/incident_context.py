"""Session-local annotations for PSOP. Original JSONL stays read-only."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import tempfile
from incident_report import analyze


def utc(value):
    t = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if t.tzinfo is None:
        raise ValueError('Use UTC ou inclua o fuso horário')
    return t.astimezone(timezone.utc).isoformat()


def classify(report, notes):
    groups = {g['utc']:g['channels'] for g in report['simultaneous']}
    totals = dict(confirmedTests=0, maintenanceWindow=0, unclassified=0)
    for e in report['incidents']:
        k, start = e['channel'], e['firstAbsent']
        related = [n for n in groups.get(start, []) if n != k]
        e['sameSampleChannels'] = related
        e['cause'] = 'UNDETERMINED'
        context = 'unclassified'
        for a in notes:
            if a['channel'] != k:
                continue
            if a['type']=='test' and a['at']==start:
                context = 'confirmedTests'
                break
            if a['type']=='window' and a['start'] <= start < a['end']:
                context = 'maintenanceWindow'
        e['context'] = context
        totals[context] += 1
    report['contexts'] = totals
    return report


def review(path, test=None, window=None):
    path = path.resolve(strict=True)
    side = path.with_name(path.name + '.context.json')
    with path.open(encoding='utf-8',errors='replace') as f:
        report = analyze(f)
    notes = json.loads(side.read_text()) if side.exists() else []
    note = None
    if test:
        k, t = test
        t = utc(t)
        if not any(e['channel']==k and e['firstAbsent']==t for e in report['incidents']):
            raise ValueError('Nenhum incidente nesse canal e horário de primeira ausência')
        note = dict(type='test',channel=k,at=t)
    elif window:
        k, start, end = window
        start, end = utc(start), utc(end)
        if k not in report['channels'] or start>=end:
            raise ValueError('Canal ou intervalo inválido')
        note = dict(type='window',channel=k,start=start,end=end)
    if note and not any(note.items() <= a.items() for a in notes):
        notes.append(dict(note, recordedAt=datetime.now(timezone.utc).isoformat()))
        with tempfile.NamedTemporaryFile(mode='w',dir=side.parent,delete=False) as tmp:
            try:
                json.dump(notes,tmp,indent=2)
                tmp.flush()
                os.fsync(tmp.fileno())
                os.replace(tmp.name,side)
            finally:
                if os.path.exists(tmp.name):
                    os.unlink(tmp.name)
    return classify(report, notes)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('session',type=Path)
    g = p.add_mutually_exclusive_group()
    g.add_argument('--test', nargs=2, metavar=('CHANNEL','FIRST_ABSENT'))
    g.add_argument('--maintenance',nargs=3,metavar=('CHANNEL','START','END'))
    p.add_argument('--json',action='store_true')
    args = p.parse_args()
    try:
        r = review(args.session,args.test,args.maintenance)
    except (OSError,ValueError,KeyError,TypeError) as error:
        p.error(str(error))
    if args.json:
        print(json.dumps(r))
        return
    labels = dict(confirmedTests='TESTE_CONFIRMADO', maintenanceWindow='JANELA_MANUTENCAO',
                  unclassified='SEM_CLASSIFICACAO')
    print(args.session.name, 'amostras',r['samples'],'inválidas',r['invalid'],'lacunas',r['gaps'])
    for e in r['incidents']:
        others = ','.join(e['sameSampleChannels'])
        print('CH'+e['channel'],e['firstAbsent'],labels[e['context']],e['outcome'],
              str(e['observedSeconds'])+'s' if 'observedSeconds' in e else '',
              'mesma coleta CH'+others if others else '')
    for k,n in r['contexts'].items():
        print(labels[k],n)


if __name__ == '__main__':
    main()
