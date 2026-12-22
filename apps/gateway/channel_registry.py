"""Last known channel metadata and observed transitions, local only."""
import fcntl
import hashlib
import json
import os
import tempfile
from pathlib import Path


def fingerprint(value):
    return hashlib.sha256(value.strip().encode()).hexdigest()


def update(report, folder, failed=()):
    recorder = (report.get('recorder') or {}).get('serial')
    stamp = report.get('observedAtEpoch')
    if not recorder or not recorder.strip() or not report.get('reachable') or not stamp:
        return None
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = folder / (fingerprint(recorder) + '.registry')
    with path.with_suffix('.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = json.loads(path.read_text()) if path.exists() else dict(at=0, channels={}, events=[])
        if stamp <= state['at']:
            return None
        rows = {}
        valid = 'queryDevList' not in failed
        for row in report['channels']:
            n = row.get('channelNumber')
            if type(n) is not int or n < 1 or str(n) in rows:
                valid = False
                break
            rows[str(n)] = row
        if not valid:
            rows = {}
        channels = state['channels']
        gap = stamp - state['at'] > 120
        for key in sorted(set(rows) | set(channels)):
            item = channels.setdefault(key, dict(firstListed=stamp, lastKnown={}, losses=0, returns=0))
            old = item.get('status')
            row = rows.get(key)
            changes = []
            status = 'NOT_LISTED' if valid else 'UNKNOWN'
            if row is not None:
                item['lastListed'] = stamp
                online = row.get('online') if 'queryOnlineChlList' not in failed else None
                status = 'ONLINE' if online is True else 'OFFLINE' if online is False else 'UNKNOWN'
                if online is True:
                    item['lastOnline'] = stamp
                known = item['lastKnown']
                serial = row.get('serial')
                if serial and serial.strip():
                    token = fingerprint(serial)
                    source = row.get('serialSource') or 'NVR'
                    tokens = item.setdefault('tokensBySource', {})
                    if item.get('cameraToken'):
                        tokens.setdefault(item.get('serialSource', 'NVR'), item['cameraToken'])
                    if tokens.get(source) not in (None, token):
                        changes.append('SERIAL_CHANGED_REVIEW')
                        known.clear()
                    tokens[source] = token
                    item['cameraToken'] = token
                    item['serialSource'] = source
                    item['lastSerialAt'] = stamp
                item['identity'] = 'SERIAL_REPORTED' if serial and serial.strip() else 'CHANNEL_ONLY'
                for field in ('name','model','ip','poeIndex','channelId','cameraMaker','firmware','mac'):
                    value = row.get(field)
                    if value is None or value == '':
                        continue
                    if field in known and known[field] != value:
                        changes.append(field + '_CHANGED')
                    known[field] = value
            else:
                item['identity'] = 'CHANNEL_ONLY'
            missing = ('NOT_LISTED','OFFLINE')
            if not gap and old == 'ONLINE' and status in missing:
                item['losses'] += 1
                changes.append('LOSS')
            if not gap and old in missing and status == 'ONLINE':
                item['returns'] += 1
                changes.append('RETURN')
            item['status'] = status
            if changes or old != status:
                state['events'].append(dict(at=stamp, channel=key, before=old, after=status, flags=changes))
        state['at'] = stamp
        state['events'] = state['events'][-1000:]
        for key, item in channels.items():
            item['repeatedLoss'] = sum(1 for e in state['events'] if e['channel']==key
                and e['at'] >= stamp-600 and 'LOSS' in e['flags']) >= 2
        with tempfile.NamedTemporaryFile(dir=folder, mode='w', delete=False) as out:
            try:
                json.dump(state, out, allow_nan=False)
                out.flush()
                os.fsync(out.fileno())
                os.replace(out.name, path)
            finally:
                if os.path.exists(out.name):
                    os.unlink(out.name)
        return state


def summary(state):
    if not state:
        return 'Registry unchanged: check recorder serial or timestamp'
    return ' | '.join(f"CH{k} {v['status']} {v['identity']} losses={v['losses']} returns={v['returns']}"
                      + (' REPEATED_LOSS' if v['repeatedLoss'] else '')
                      for k,v in sorted(state['channels'].items()))


if __name__ == '__main__':
    import sys
    source = Path(sys.argv[1])
    with tempfile.TemporaryDirectory() as tmp:
        print('Offline preview:', summary(update(json.loads(source.read_text()), Path(tmp))))
