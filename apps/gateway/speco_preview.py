"""Read one site-bound Speco inventory. JSON over private stdin/stdout only."""
import ipaddress
import json
from pathlib import Path
import sys
import urllib.request

from asset_inventory import snapshot
from speco_n8nrl import (DEFAULT_LOCAL_ENV, DEFAULT_LOCAL_MAP, SpecoLoginError,
                          SpecoNRLClient, _load_simple_env, _load_speco_map)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def preview(req, config, mapped_id):
    site = config.get('PSOP_DISCOVERY_SITE_ID')
    existing = config.get('PSOP_SPECO_RECORDER_DEVICE_ID') or mapped_id
    if (not req.get('siteId') or (site and site != req['siteId'])
            or (not site and not existing)
            or (existing and existing not in req['recorders'])
            or (mapped_id and mapped_id != existing)):
        return {'error': 'SITE'}
    host = ipaddress.IPv4Address(config['PSOP_SPECO_HOST'])
    port = int(config.get('PSOP_SPECO_PORT', '80'))
    if not any(host in ipaddress.ip_network(n) for n in
               ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')) or req['port'] != port:
        return {'error': 'TARGET'}
    client = SpecoNRLClient(str(host), port=port, timeout=4)
    client._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(),
                                                 urllib.request.HTTPCookieProcessor(client._cookie_jar))
    client.guard_dir = Path.home() / '.psop' / 'speco-cooldown'
    client.local_inventory = True
    try:
        client.login(req['username'], req['password'])
    except SpecoLoginError as exc:
        return {'error': 'LOCKED' if exc.locked else 'LOGIN'}
    data = client.collect()
    sources = set(data.get('coreSourcesSucceeded', []))
    if not {'queryBasicCfg', 'queryDevList'} <= sources:
        return {'error': 'INCOMPLETE'}
    report = snapshot(data, None)
    serial = (report['recorder'].get('serial') or '').strip().upper()
    if not serial or serial != req['serial'].strip().upper():
        return {'error': 'SERIAL'}
    if 'queryStorageDevInfo' not in sources:
        report.update(storageState='UNKNOWN', disks=[])
    if len(report['channels']) > 128 or len(report['disks']) > 32:
        return {'error': 'INCOMPLETE'}
    return {'report': report, 'existing': bool(existing)}


if __name__ == '__main__':
    try:
        config = _load_simple_env(DEFAULT_LOCAL_ENV)
        mapped = _load_speco_map(DEFAULT_LOCAL_MAP)['recorder']['deviceId'] if DEFAULT_LOCAL_MAP.exists() else None
        result = preview(json.load(sys.stdin), config, mapped)
        print(json.dumps(result, allow_nan=False))
    except Exception:
        print('{"error":"UNAVAILABLE"}')
