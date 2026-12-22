"""Read-only analysis of one PSOP watch session at a time. No network."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path


def analyze(lines, gap=120, window=600):
    report = dict(samples=0, invalid=0, gaps=0, channels={}, incidents=[], simultaneous=[])
    active, last, starts = {}, {}, {}
    prev = None

    def interrupt():
        for event in active.values():
            event['outcome'] = 'UNKNOWN_AFTER'
        active.clear()
        last.clear()
        starts.clear()

    for line in lines:
        try:
            row = json.loads(line)
            if not isinstance(row, dict) or row.get('source') != 'SPECO_REPORT':
                raise ValueError()
            t = datetime.fromisoformat(row['utc'].replace('Z','+00:00'))
            if t.tzinfo is None or (prev and t <= prev):
                raise ValueError()
            t = t.astimezone(timezone.utc)
            raw = row['channels']
            if not isinstance(raw, dict) or any(not k.isdecimal() for k in raw):
                raise ValueError()
        except (ValueError, TypeError, KeyError, AttributeError):
            report['invalid'] += 1
            interrupt()
            continue
        if prev and (t-prev).total_seconds() > gap:
            report['gaps'] += 1
            interrupt()
        prev = t
        stamp = t.isoformat()
        report['samples'] += 1
        group = []
        for k in sorted(set(raw) | set(report['channels']), key=int):
            stat = report['channels'].setdefault(k, dict(online=0, absent=0, unknown=0,
                losses=0, returns=0, repeated=False, recordingAbnormal=0))
            pair = raw.get(k)
            state = 'UNKNOWN'
            if row.get('reachable') is True and isinstance(pair, list) and len(pair)==2:
                state = pair[0]
                if pair[1] == 'ABNORMAL':
                    stat['recordingAbnormal'] += 1
            if state == 'ONLINE':
                stat['online'] += 1
                if k in active:
                    event = active.pop(k)
                    event.update(outcome='RETURNED', firstOnlineAfter=stamp,
                        observedSeconds=(t-datetime.fromisoformat(event['firstAbsent'])).total_seconds())
                    stat['returns'] += 1
                last[k] = stamp
            elif state in ('OFFLINE','NOT_LISTED'):
                stat['absent'] += 1
                if k not in active:
                    prior = last.pop(k, None)
                    event = dict(channel=k, lastOnlineBefore=prior, firstAbsent=stamp,
                                 outcome='OPEN_AT_END', states=[], absentSamples=0)
                    active[k] = event
                    report['incidents'].append(event)
                    if prior:
                        group.append(k)
                        stat['losses'] += 1
                        before = starts.get(k)
                        if before and (t-before).total_seconds() <= window:
                            stat['repeated'] = True
                        starts[k] = t
                event = active[k]
                event['lastAbsent'] = stamp
                event['absentSamples'] += 1
                if state not in event['states']:
                    event['states'].append(state)
            else:
                stat['unknown'] += 1
                if k in active:
                    active.pop(k)['outcome'] = 'UNKNOWN_AFTER'
                last.pop(k, None)
                starts.pop(k, None)
        if len(group)>1:
            report['simultaneous'].append(dict(utc=stamp,channels=group))
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('sessions', nargs='+', type=Path)
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()
    for path in args.sessions:
        with path.open(encoding='utf-8', errors='replace') as stream:
            r = analyze(stream)
        if args.json:
            print(json.dumps(r))
            continue
        print(path.name, 'amostras', r['samples'], 'inválidas', r['invalid'], 'lacunas', r['gaps'])
        for k,v in sorted(r['channels'].items(),key=lambda x:int(x[0])):
            print(f"CH{k} online={v['online']} ausente={v['absent']} incerto={v['unknown']} "
                  f"perdas={v['losses']} retornos={v['returns']} gravacao_anormal={v['recordingAbnormal']}",
                  'REPETICAO_10_MIN' if v['repeated'] else '')
        for e in r['incidents']:
            duration = e.get('observedSeconds')
            timing = f"até retorno observado={duration:g}s" if duration is not None else ''
            print('CH'+e['channel'], e['firstAbsent'], '/'.join(e['states']), e['outcome'],
                  timing, '' if e['lastOnlineBefore'] else 'SEM_BASE_ANTERIOR')
        for g in r['simultaneous']:
            print('Ausências na mesma coleta',g['utc'], ','.join(g['channels']))


if __name__ == '__main__':
    main()
