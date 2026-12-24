"""Synthetic Intelbras (Dahua-family CGI) DVR for local lab testing.

Loopback-only HTTP server speaking just enough digest-auth CGI for
``intelbras_preview`` / ``intelbras_collector`` to run end to end in the
dashboard without real equipment. Every value is clearly synthetic
(MOCK serial/model/MAC); nothing here is a real device, credential or
client. It never binds a non-loopback address.

Run:  python3 mock_intelbras_dvr.py [--port 18080] [--no-storage]
Then point apps/gateway/.env.intelbras.local at 127.0.0.1:<port> and use
the synthetic login printed at startup (mock-reader / mock-password,
overridable via PSOP_MOCK_USERNAME / PSOP_MOCK_PASSWORD).
"""
import argparse
import hashlib
import hmac
import ipaddress
import os
import re
import secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REALM = 'PSOP Mock DVR (synthetic)'

# Endpoint path -> synthetic key=value body. Names/fields mirror what
# intelbras_cgi parses; values are invented and labelled MOCK.
RESPONSES = {
    '/cgi-bin/magicBox.cgi?action=getSystemInfo': (
        'serialNumber=MOCK123456789\n'
        'deviceType=MHDX-MOCK\n'
        'hardwareVersion=1.0-mock\n'
        'deviceName=PSOP Mock DVR (synthetic)\n'),
    '/cgi-bin/magicBox.cgi?action=getDeviceType': 'type=MHDX-MOCK\n',
    '/cgi-bin/magicBox.cgi?action=getSoftwareVersion':
        'version=4.000.0000000.0-mock\n',
    '/cgi-bin/magicBox.cgi?action=getVendor': 'vendor=Intelbras\n',
    '/cgi-bin/configManager.cgi?action=getConfig&name=ChannelTitle': (
        'table.ChannelTitle[0].Name=Entrada (mock)\n'
        'table.ChannelTitle[1].Name=Caixa (mock)\n'
        'table.ChannelTitle[2].Name=Estoque (mock)\n'
        'table.ChannelTitle[3].Name=Estacionamento (mock)\n'),
    '/cgi-bin/configManager.cgi?action=getConfig&name=RemoteDevice': (
        'table.RemoteDevice[0].Vendor=Intelbras\n'
        'table.RemoteDevice[0].DeviceType=IP-MOCK\n'
        'table.RemoteDevice[0].SerialNo=MOCKCAM000001\n'
        'table.RemoteDevice[0].Address=192.0.2.10\n'
        'table.RemoteDevice[1].Vendor=Intelbras\n'
        'table.RemoteDevice[1].DeviceType=IP-MOCK\n'
        'table.RemoteDevice[1].SerialNo=MOCKCAM000002\n'
        'table.RemoteDevice[1].Address=192.0.2.11\n'),
    '/cgi-bin/configManager.cgi?action=getConfig&name=Network':
        'table.Network.eth0.PhysicalAddress=00:11:22:33:44:66\n',
    '/cgi-bin/storageDevice.cgi?action=getDeviceAllInfo': (
        'list[0].Model=MOCK-HDD-1000\n'
        'list[0].SerialNo=MOCKDISK00001\n'
        'list[0].Interface=SATA\n'
        'list[0].TotalBytes=1000204886016\n'
        'list[0].FreeBytes=500000000000\n'
        'list[0].State=Normal\n'),
}
STORAGE_PATH = '/cgi-bin/storageDevice.cgi?action=getDeviceAllInfo'


def _md5(text):
    return hashlib.md5(text.encode()).hexdigest()


def digest_ok(header, method, uri, username, password, nonce):
    """Verify an RFC 2617 digest response (qop=auth or legacy)."""
    if not header or not header.startswith('Digest '):
        return False
    fields = dict(re.findall(r'(\w+)="([^"]*)"', header))
    fields.update(re.findall(r'(\w+)=([^",\s]+)', header))
    if fields.get('username') != username or fields.get('nonce') != nonce:
        return False
    ha1 = _md5(f'{username}:{REALM}:{password}')
    ha2 = _md5(f'{method}:{uri}')
    if fields.get('qop'):
        expected = _md5(':'.join((ha1, nonce, fields.get('nc', ''),
                                  fields.get('cnonce', ''),
                                  fields['qop'], ha2)))
    else:
        expected = _md5(f'{ha1}:{nonce}:{ha2}')
    return hmac.compare_digest(expected, fields.get('response', ''))


def make_handler(username, password, storage=True):
    nonce = secrets.token_hex(16)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass  # never log requests (paths are fine, silence is safer)

        def _challenge(self):
            self.send_response(401)
            self.send_header(
                'WWW-Authenticate',
                f'Digest realm="{REALM}", nonce="{nonce}", qop="auth", '
                f'opaque="{nonce}"')
            self.send_header('Content-Length', '0')
            self.end_headers()

        def do_GET(self):
            if not digest_ok(self.headers.get('Authorization'), 'GET',
                             self.path, username, password, nonce):
                return self._challenge()
            body = RESPONSES.get(self.path)
            if body is None or (self.path == STORAGE_PATH and not storage):
                self.send_response(404)
                self.send_header('Content-Length', '0')
                return self.end_headers()
            data = body.encode()
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    return Handler


def serve(host='127.0.0.1', port=18080, username='mock-reader',
          password='mock-password', storage=True):
    if not ipaddress.ip_address(host).is_loopback:
        raise ValueError('mock DVR binds loopback only')
    return ThreadingHTTPServer(
        (host, port), make_handler(username, password, storage))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=18080)
    parser.add_argument('--no-storage', action='store_true',
                        help='storage endpoint 404s (UNKNOWN disk test)')
    args = parser.parse_args()
    username = os.environ.get('PSOP_MOCK_USERNAME', 'mock-reader')
    password = os.environ.get('PSOP_MOCK_PASSWORD', 'mock-password')
    server = serve(port=args.port, username=username, password=password,
                   storage=not args.no_storage)
    print(f'PSOP mock Intelbras DVR (synthetic) on '
          f'http://127.0.0.1:{args.port}  login: {username} / {password}')
    print('Ctrl-C to stop.')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
