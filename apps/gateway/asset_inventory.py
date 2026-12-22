"""Local snapshot. No active network discovery or upload."""
import ipaddress
import json
import os
import re
import subprocess
import tempfile


def identity(node):
    def first(*keys):
        if node is not None:
            for key in keys:
                value = (node.findtext(key) or node.get(key) or '').strip()
                if value and value.lower() not in ('unknown', 'n/a', 'null', '-'):
                    return value[:160]
        return None
    return dict(manufacturer=first('manufacturer', 'vendor', 'brand', 'factoryName'),
                serial=first('serialNumber', 'serialNo', 'serialNum', 'sn', 'SN', 'diskSN'),
                model=first('model', 'diskModel', 'productModel', 'deviceModel', 'devModel'))


def neighbors(lines):
    rows = set()
    for ip, mac, interface in re.findall(
            r'\(([0-9.]+)\)\s+at\s+((?:[0-9a-fA-F]{1,2}:){5}[0-9a-fA-F]{1,2})\s+on\s+(\S+)', lines):
        try:
            address = ipaddress.IPv4Address(ip)
        except ValueError:
            continue
        parts = bytes.fromhex(''.join(s.zfill(2) for s in mac.split(':')))
        if address.is_multicast or parts[0] & 1 or not any(parts):
            continue
        rows.add((ip, parts.hex(':'), interface))
    return [dict(ip=i, mac=m, interface=f, source='ARP_CACHE') for i,m,f in sorted(rows)]


def snapshot(data, cache):
    storage = data.get('storage') or {}
    def asset(row, fields):
        return {k: row.get(k) for k in ('manufacturer','model','serial',*fields)}
    recorder = asset(data.get('recorder') or {}, ['firmware','hardwareVersion','name'])
    recorder['host'] = data.get('host')
    channels = []
    for row in data.get('channels', []):
        child = asset(row, ['channelId','channelNumber','name','ip','firmware','online',
                            'recordingAvailability','poeIndex','factoryName',
                            'cameraInfoStatus','cameraMaker','mac','firmwareSource','serialSource'])
        child['manufacturer'] = child['manufacturer'] or row.get('manufacturerReported')
        channels.append(child)
    return dict(schema='psop.inventory.v1', source='SPECO_NVR_REPORT',
                observedAtEpoch=data.get('observedAtEpoch'), recorder=normalize(recorder),
                reachable=data.get('recorderReachable'), channels=list(map(normalize, channels)),
                storageState=storage.get('state','UNKNOWN'),
                disks=[normalize(asset(d, ['id','slotIndex','interfaceType','sizeRaw','freeSpaceRaw',
                                 'status','encryptionStatus'])) for d in storage.get('disks',[])],
                neighbors=neighbors(cache) if cache is not None else None)


def local_report(data):
    try:
        cache = subprocess.check_output(['/usr/sbin/arp','-an'], text=True,
                                        stderr=subprocess.DEVNULL, timeout=5)
    except (OSError, subprocess.SubprocessError, UnicodeError):
        cache = None
    report = snapshot(data, cache)
    report['arpStatus'] = ('UNAVAILABLE' if cache is None else
                           'EMPTY' if not cache.strip() else
                           'OBSERVED' if report['neighbors'] else 'NO_USABLE_ROWS')
    return report


def update_latest(data, folder, *, captured=None):
    import hashlib
    if not data.get('recorderReachable') or not data.get('host'):
        return None
    report = local_report(data)
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    key = hashlib.sha256(data['host'].encode()).hexdigest()[:16]
    path = folder / (key + '.json')
    with tempfile.NamedTemporaryFile(mode='w', dir=folder, delete=False) as out:
        try:
            json.dump(report, out, allow_nan=False, indent=2)
            out.flush()
            os.replace(out.name, path)
        finally:
            if os.path.exists(out.name):
                os.unlink(out.name)
    if captured is not None:
        captured.update(report)
    return path


def save_inventory(data):
    report = local_report(data)
    with tempfile.NamedTemporaryFile(mode='w', dir=os.path.expanduser('~'),
                                     prefix='psop-inventory-', suffix='.json', delete=False) as out:
        json.dump(report, out, indent=2, allow_nan=False)
    print(out.name)
    print('Channels:', len(report['channels']), 'Storage:', report['storageState'],
          'Disks:', len(report['disks']), 'ARP:', len(report['neighbors']) if report['neighbors'] is not None else 'unavailable')
    for disk in report["disks"]:
        print("HD", disk["slotIndex"], "marca", disk["manufacturer"], "modelo", disk["model"], "serial presente", bool(disk["serial"]))
    return 0 if report['reachable'] else 2


# Exact matches from manufacturer catalogs, never infer from a prefix.
CATALOG = {
    'N8NRL': 'Speco Technologies',
    'DS-2CD2122FWD-IS': 'Hikvision',
    'DS-2CD2123G0-I': 'Hikvision',
    'ST1000LM035-1RK172': 'Seagate',
}


def normalize(row):
    raw = row.get('manufacturerRaw', row.get('manufacturer'))
    label = str(raw or '').strip()
    if label.upper() in ('ONVIF', 'RTSP', 'UNKNOWN', 'N/A', '-'):
        label = ''
    match = CATALOG.get(str(row.get('model') or '').strip().upper())
    return dict(row, manufacturerRaw=raw, manufacturer=label or match,
                manufacturerSource=('RECORDER_REPORT' if label else
                                    'INFERRED_FROM_MODEL' if match else 'UNKNOWN'))


def summary(report):
    for row in [report['recorder'], *report['channels'], *report['disks']]:
        item = normalize(row)
        print(item.get('channelNumber', '-'), item.get('model'),
              item['manufacturer'], item['manufacturerSource'])
    for disk in report['disks']:
        size, free = disk.get('sizeRaw'), disk.get('freeSpaceRaw')
        if (isinstance(size, (int, float)) and isinstance(free, (int, float))
                and size > 0 and 0 <= free <= size):
            print(f'Used: {100 * (size-free)/size:.2f}%')
    try:
        cache = subprocess.check_output(['/usr/sbin/arp', '-an'], text=True,
                                        stderr=subprocess.DEVNULL, timeout=5)
        print('ARP now: lines', len(cache.splitlines()), 'incomplete',
              cache.count('(incomplete)'), 'accepted', len(neighbors(cache)))
    except (OSError, subprocess.SubprocessError, UnicodeError):
        print('ARP unavailable')


if __name__ == '__main__':
    import sys
    with open(sys.argv[1], encoding='utf-8') as stream:
        summary(json.load(stream))
