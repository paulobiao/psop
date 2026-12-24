"""Read one site-bound Intelbras (Dahua-family CGI) inventory.

JSON over private stdin/stdout only, mirroring ``speco_preview.py`` with one
deliberate difference: there is no operator-typed serial. The operator
supplies only connection basics (site, host, port, local credentials); the
equipment reports its own identity, channels and disks. The host must match
the locally configured private address, so a request can never aim this at
an arbitrary target (anti-SSRF). Credentials and serials are never logged;
errors are generic codes only.
"""
import hashlib
import ipaddress
import json
import math
import os
from pathlib import Path
import re
import sys
import time
import urllib.error
import urllib.request

from intelbras_cgi import parse_kv, snapshot
from speco_n8nrl import CONFIG_DIR, DEFAULT_LOCAL_ENV, _load_simple_env

# name -> read-only CGI path. Core sources must answer or the preview is
# INCOMPLETE; optional sources may be absent (storage absence is UNKNOWN,
# never "no disk").
ENDPOINTS = {
    'magicBox.getSystemInfo': '/cgi-bin/magicBox.cgi?action=getSystemInfo',
    'configManager.ChannelTitle':
        '/cgi-bin/configManager.cgi?action=getConfig&name=ChannelTitle',
    'magicBox.getDeviceType': '/cgi-bin/magicBox.cgi?action=getDeviceType',
    'magicBox.getSoftwareVersion':
        '/cgi-bin/magicBox.cgi?action=getSoftwareVersion',
    'magicBox.getVendor': '/cgi-bin/magicBox.cgi?action=getVendor',
    'configManager.RemoteDevice':
        '/cgi-bin/configManager.cgi?action=getConfig&name=RemoteDevice',
    'configManager.Network':
        '/cgi-bin/configManager.cgi?action=getConfig&name=Network',
    'storageDevice.getDeviceAllInfo':
        '/cgi-bin/storageDevice.cgi?action=getDeviceAllInfo',
}
CORE = ('magicBox.getSystemInfo', 'configManager.ChannelTitle')
_PRIVATE = ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')
_MAX_BODY = 512 * 1024
_COOLDOWN_SECONDS = 120


class IntelbrasAuthError(Exception):
    def __init__(self, locked=False):
        super().__init__('auth')
        self.locked = locked


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _digest_transport(host, port, username, password, timeout=4):
    """Default transport: digest-auth GETs, no proxy, no redirect."""
    base = f'http://{host}:{port}/'
    manager = urllib.request.HTTPPasswordMgrWithDefaultRealm()
    manager.add_password(None, base, username, password)
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({}), NoRedirect(),
        urllib.request.HTTPDigestAuthHandler(manager))

    def fetch(path):
        request = urllib.request.Request(base.rstrip('/') + path,
                                         headers={'Accept': 'text/plain'})
        try:
            with opener.open(request, timeout=timeout) as response:
                body = response.read(_MAX_BODY + 1)
                status = response.status
        except urllib.error.HTTPError as exc:
            body = exc.read(_MAX_BODY + 1) if exc.fp else b''
            if exc.code in (401, 403):
                text = body.decode('utf-8', 'replace').lower()
                raise IntelbrasAuthError(
                    locked='lock' in text) from None
            return exc.code, ''
        if len(body) > _MAX_BODY:
            raise ValueError('response too large')
        return status, body.decode('utf-8', 'replace')

    return fetch


def _cooldown_path(guard_dir, host):
    key = hashlib.sha256(host.lower().encode()).hexdigest()
    return Path(guard_dir) / key


def _cooldown_active(guard_dir, host, now):
    try:
        deadline = int(_cooldown_path(guard_dir, host).read_text() or '0')
    except (OSError, ValueError):
        return False
    return deadline > now


def _start_cooldown(guard_dir, host, now):
    try:
        path = _cooldown_path(guard_dir, host)
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        path.write_text(str(math.ceil(now + _COOLDOWN_SECONDS)))
        os.chmod(path, 0o600)
    except OSError:
        pass  # API rate limit still applies; never fail open into a retry loop


def _index_count(text, pattern):
    return len({int(m.group(1)) for m in
                (re.match(pattern, k) for k in parse_kv(text)) if m})


def preview(req, config, transport=None, guard_dir=None, now=None):
    now = time.time() if now is None else now
    site = config.get('PSOP_DISCOVERY_SITE_ID')
    if not req.get('siteId') or (site and site != req['siteId']):
        return {'error': 'SITE'}
    configured = (config.get('PSOP_INTELBRAS_HOST') or '').strip()
    try:
        host = ipaddress.IPv4Address(configured)
        port = int(config.get('PSOP_INTELBRAS_PORT', '80'))
    except ValueError:
        return {'error': 'TARGET'}
    if (not any(host in ipaddress.ip_network(n) for n in _PRIVATE)
            or str(req.get('host') or '').strip() != str(host)
            or req.get('port') != port):
        return {'error': 'TARGET'}
    username = req.get('username') or ''
    password = req.get('password') or ''
    if not (1 <= len(username) <= 64 and 1 <= len(password) <= 64):
        return {'error': 'LOGIN'}
    guard_dir = guard_dir or Path.home() / '.psop' / 'intelbras-cooldown'
    if _cooldown_active(guard_dir, str(host), now):
        return {'error': 'LOCKED'}
    fetch = transport or _digest_transport(str(host), port, username, password)
    responses = {}
    for name, path in ENDPOINTS.items():
        try:
            status, text = fetch(path)
        except IntelbrasAuthError as exc:
            _start_cooldown(guard_dir, str(host), now)
            return {'error': 'LOCKED' if exc.locked else 'LOGIN'}
        except (OSError, ValueError):
            status, text = 0, ''
        if status == 200 and text.strip():
            responses[name] = text
        elif name in CORE:
            return {'error': 'INCOMPLETE'}
    if (_index_count(responses['configManager.ChannelTitle'],
                     r'table\.ChannelTitle\[(\d+)\]\.') > 128
            or _index_count(responses.get('storageDevice.getDeviceAllInfo', ''),
                            r'(?:list|table\.Storage)\[(\d+)\]\.') > 32):
        return {'error': 'INCOMPLETE'}
    report = snapshot(responses, observed_at_epoch=int(now))
    if not report['recorder'].get('serial'):
        return {'error': 'INCOMPLETE'}
    report['reachable'] = True
    report['recorder']['host'] = str(host)
    return {'report': report, 'existing': False}


if __name__ == '__main__':
    try:
        config = {**_load_simple_env(DEFAULT_LOCAL_ENV),
                  **_load_simple_env(CONFIG_DIR / '.env.intelbras.local')}
        print(json.dumps(preview(json.load(sys.stdin), config),
                         allow_nan=False))
    except Exception:
        print('{"error":"UNAVAILABLE"}')
