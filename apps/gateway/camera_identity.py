"""Single, operator-initiated local camera inventory via recorder-reported proxies."""
from collections import Counter
import getpass
from pathlib import Path
import re

from asset_inventory import update_latest
from channel_registry import update, summary
from child_device_discovery import (DeviceCandidate, DeviceCredential,
                                    DiscoveredEndpoint, HikvisionIsapiProvider)


def plan(data, port):
    rows = data.get('channels', [])
    counts = Counter(c.get('poePortReported') for c in rows)
    for c in rows:
        p = c.get('poePortReported')
        if c.get('online') is not True:
            status = 'NOT_ONLINE'
        elif not (c.get('model') or '').upper().startswith(('DS-', 'IDS-')):
            status = 'UNSUPPORTED_MODEL'
        elif type(p) is not int or not 1024 <= p <= 65535 or p == port:
            status = 'NO_USABLE_PROXY'
        elif counts[p] != 1:
            status = 'AMBIGUOUS_PROXY'
        else:
            status = 'PROXY_REPORTED'
        c['cameraInfoStatus'] = status
    return [c for c in rows if c['cameraInfoStatus'] == 'PROXY_REPORTED']


def read(rows, host, credential, provider):
    results = []
    for c in rows:
        endpoint = DiscoveredEndpoint('http', host, c['poePortReported'],
                                      'RECORDER_PROXY', 'RECORDER_REPORTED_PROXY')
        candidate = DeviceCandidate(c.get('channelId'), None, c['model'], None, None, endpoint)
        try:
            info = provider.enrich(candidate, credential, 4)
        except Exception:
            c['cameraInfoStatus'] = 'READ_ERROR'
            break
        c['cameraInfoStatus'] = info.status
        if info.status in ('AUTH_FAILED', 'HTTP_ERROR'):
            break
        if info.status != 'ENRICHED':
            continue
        if not info.model or info.model.strip().upper() != c['model'].strip().upper():
            c['cameraInfoStatus'] = 'MODEL_UNCONFIRMED'
            continue
        serial = (info.serial or '').strip()
        if serial.lower() in ('unknown','n/a','none','null','-') or not serial.strip('0'):
            serial = ''
        results.append((c, info, serial))
    counts = Counter(s for _, _, s in results if s)
    for c, info, serial in results:
        if serial and counts[serial] > 1:
            c['cameraInfoStatus'] = 'DUPLICATE_SERIAL_REVIEW'
            continue
        if serial and c.get('serial') and serial != c['serial']:
            c['cameraInfoStatus'] = 'SERIAL_CONFLICT'
            c.pop('serial', None)
            continue
        if serial:
            c.update(serial=serial, serialSource='HIKVISION_ISAPI')
        if info.maker and info.maker.upper() != 'ONVIF':
            c['cameraMaker'] = info.maker
        if info.firmware:
            c.update(firmware=info.firmware, firmwareSource='HIKVISION_ISAPI')
        mac = (info.mac or '').lower().replace('-', ':')
        if re.fullmatch(r'(?:[0-9a-f]{2}:){5}[0-9a-f]{2}', mac) and mac != '00:00:00:00:00:00' and not int(mac[:2],16) & 1:
            c['mac'] = mac
        c['cameraInfoStatus'] = 'SERIAL_REPORTED' if serial else 'NO_SERIAL'


def run(data, host, port, live):
    if not data.get('recorderReachable') or not data.get('channels'):
        print('No channels reported')
        return 2
    rows = plan(data, port)
    if live and rows:
        user = input('Hikvision read-only user shared by eligible cameras (blank cancels): ').strip()
        if not user:
            return 2
        password = getpass.getpass('Hikvision password: ')
        if not password:
            return 2
        read(rows, host, DeviceCredential(user, password), HikvisionIsapiProvider())
    for c in data['channels']:
        print('CH', c.get('channelNumber'), c['cameraInfoStatus'],
              'serial:', bool(c.get('serial')), 'MAC:', bool(c.get('mac')),
              'firmware:', bool(c.get('firmware')), 'maker:', bool(c.get('cameraMaker')))
    if live and rows:
        report = {}
        root = Path.home() / '.psop'
        update_latest(data, root / 'inventory', captured=report)
        print(summary(update(report, root / 'registry', data.get('coreSourcesFailed', []))))
    return 0
