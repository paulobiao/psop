"""One private, append-only trace per manual inventory watch."""
from datetime import datetime, timezone
import json
import os
import tempfile


class History:
    def __init__(self, folder):
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=folder, prefix='watch-', suffix='.jsonl',
                                         delete=False) as stream:
            self.path = stream.name
        self.last = {}

    def record(self, data):
        failed = set(data.get('coreSourcesFailed', []))
        seen = {}
        for row in data.get('channels', []):
            number = row.get('channelNumber')
            if type(number) is not int:
                continue
            value = row.get('online') if data.get('statusSourceAvailable') else None
            link = 'ONLINE' if value is True else 'OFFLINE' if value is False else 'UNKNOWN'
            rec = row.get('recordingAvailability')
            if rec not in ('AVAILABLE', 'ABNORMAL', 'NOT_AVAILABLE_NO_STORAGE'):
                rec = 'UNKNOWN'
            seen[number] = [link, rec] if number not in seen else ['UNKNOWN','UNKNOWN']
        state = {}
        changes = []
        for n in sorted(set(seen) | set(self.last)):
            if not data.get('recorderReachable') or 'queryDevList' in failed:
                pair = ['UNKNOWN', 'UNKNOWN']
            else:
                pair = seen.get(n, ['NOT_LISTED', 'UNKNOWN'])
            state[n] = pair
            if pair != self.last.get(n):
                changes.append(dict(channel=n, before=self.last.get(n), after=pair))
        stamp = datetime.fromtimestamp(data['observedAtEpoch'], timezone.utc).isoformat()
        sample = dict(utc=stamp, source='SPECO_REPORT', reachable=data.get('recorderReachable'),
                      channels=state, changes=changes,
                      storage=(data.get('storage') or {}).get('state','UNKNOWN'))
        with open(self.path, 'a', encoding='utf-8') as out:
            out.write(json.dumps(sample) + '\n')
            out.flush()
            os.fsync(out.fileno())
        self.last = state
        return sample


def display(sample):
    print(sample['utc'], ' '.join(f'CH{k}={v[0]}/{v[1]}' for k,v in sample['channels'].items()),
          'storage=' + str(sample['storage']), flush=True)
