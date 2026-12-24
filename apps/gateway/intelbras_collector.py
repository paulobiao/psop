"""Continuous read-only Intelbras (Dahua-family CGI) collector.

One cycle = one CGI collection (shared with the discovery preview) ->
recorder telemetry + mapped-channel observations to the PSOP API, in the
same shapes the Speco collector sends. Identity is whatever the
equipment reported, with manufacturer source labelled; serial/MAC are
sent only inside the organization API and never logged or printed.
Channel config/titles do not prove a live channel, so observations say
``unknown`` until a source proves online/offline; unmapped channels stay
recorder inventory, never invented devices. Storage that does not
answer is UNKNOWN, never "no disk". A login failure starts the shared
cooldown and is never retried aggressively.

Config lives in apps/gateway/.env.intelbras.local (out of Git) and/or
the environment; credentials and the ingestion key never go in argv:

  PSOP_INTELBRAS_HOST / PSOP_INTELBRAS_PORT   private or loopback DVR
  PSOP_INTELBRAS_USERNAME / PSOP_INTELBRAS_PASSWORD  dedicated read-only
  PSOP_API_URL            https://... (http only for loopback lab)
  PSOP_RECORDER_DEVICE_ID / PSOP_RECORDER_DEVICE_KEY  ingestion identity
  PSOP_CHANNEL_MAP        JSON {"1": "<device UUID>", ...} (optional)
  PSOP_COLLECT_INTERVAL   seconds between watch cycles (default 300)

Run:  python3 intelbras_collector.py --once | --watch [--interval N]
"""
import argparse
import ipaddress
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from intelbras_preview import _allowed_host, collect_snapshot
from recorder_inventory import (manufacturer_identity, valid_mac_address,
                                valid_serial_number)
from speco_n8nrl import (CONFIG_DIR, SpecoError, _load_simple_env,
                        validate_api_url)

VERSION = '1'


class CollectorError(Exception):
    """Generic, secret-free configuration/delivery error."""


def load_config(env=None):
    config = {**_load_simple_env(CONFIG_DIR / '.env.intelbras.local'),
              **(os.environ if env is None else env)}
    try:
        host = ipaddress.IPv4Address((config.get('PSOP_INTELBRAS_HOST')
                                      or '').strip())
        port = int(config.get('PSOP_INTELBRAS_PORT', '80'))
    except ValueError:
        raise CollectorError('PSOP_INTELBRAS_HOST/PORT invalid') from None
    if not _allowed_host(host) or not 1 <= port <= 65535:
        raise CollectorError('DVR host must be private or loopback')
    username = config.get('PSOP_INTELBRAS_USERNAME') or ''
    password = config.get('PSOP_INTELBRAS_PASSWORD') or ''
    if not (1 <= len(username) <= 64 and 1 <= len(password) <= 64):
        raise CollectorError('PSOP_INTELBRAS_USERNAME/PASSWORD missing')
    api_url = validate_api_url(config.get('PSOP_API_URL') or '')
    device_id = config.get('PSOP_RECORDER_DEVICE_ID') or ''
    device_key = config.get('PSOP_RECORDER_DEVICE_KEY') or ''
    if not device_id or not device_key:
        raise CollectorError('PSOP_RECORDER_DEVICE_ID/KEY missing')
    channel_map = {}
    raw_map = (config.get('PSOP_CHANNEL_MAP') or '').strip()
    if raw_map:
        try:
            parsed = json.loads(raw_map)
            channel_map = {int(k): str(v) for k, v in parsed.items()
                           if str(v)}
        except (ValueError, AttributeError):
            raise CollectorError('PSOP_CHANNEL_MAP must be JSON '
                                 '{"channelNumber": "deviceId"}') from None
    return {'host': host, 'port': port, 'username': username,
            'password': password, 'api_url': api_url,
            'device_id': device_id, 'device_key': device_key,
            'channel_map': channel_map}


def _number(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number >= 0 else None


def _identity_fields(item):
    identity = manufacturer_identity(item)
    fields = {'manufacturerSource': identity['manufacturerSource']}
    if identity['manufacturer']:
        fields['manufacturer'] = identity['manufacturer']
    serial = valid_serial_number(item.get('serial'))
    if serial:
        fields['serialNumber'] = serial
    mac = valid_mac_address(item.get('mac'))
    if mac:
        fields['macAddress'] = mac
    for key in ('model', 'firmware'):
        if isinstance(item.get(key), str) and item[key].strip():
            fields[key] = item[key].strip()[:120]
    return fields


def inventory_projection(report):
    """psop.recorder.v1 projection; disks null when storage UNKNOWN."""
    channels = []
    for channel in report.get('channels') or []:
        row = {**_identity_fields(channel),
               'channelNumber': channel.get('channelNumber'),
               'poeIndex': None,
               'online': channel.get('online')
               if type(channel.get('online')) is bool else None,
               'recordingAvailability':
                   channel.get('recordingAvailability') or 'UNKNOWN'}
        row.pop('firmware', None)
        if channel.get('firmware'):
            row['firmware'] = channel['firmware'][:120]
        channels.append(row)
    disks = None
    if report.get('storageState') == 'REPORTED':
        disks = []
        for disk in report.get('disks') or []:
            row = {**_identity_fields(disk),
                   'slotIndex': disk.get('slotIndex'),
                   'interfaceType': (disk.get('interfaceType') or '')[:64]
                   or None,
                   'status': (disk.get('status') or '')[:64] or None,
                   'sizeRaw': _number(disk.get('sizeRaw')),
                   'freeSpaceRaw': _number(disk.get('freeSpaceRaw'))}
            row.pop('firmware', None)
            disks.append(row)
    return {'schema': 'psop.recorder.v1',
            'observedAtEpoch': report.get('observedAtEpoch'),
            'channels': channels, 'disks': disks}


def build_telemetry(report, missing, timestamp):
    recorder = report.get('recorder') or {}
    storage_known = report.get('storageState') == 'REPORTED'
    disks = report.get('disks') or []
    issues = [{'code': 'OPTIONAL_ENRICHMENT_UNAVAILABLE',
               'source': 'ADAPTER',
               'detail': f'{name} did not answer'} for name in missing]
    details = {'storageState': 'PRESENT' if disks else
               'NOT_INSTALLED' if storage_known else 'UNKNOWN',
               'reportsUnreachable': True,
               'observedChannelCount': len(report.get('channels') or []),
               'recorderInventory': inventory_projection(report)}
    if storage_known:
        details['diskCount'] = len(disks)
    if recorder.get('hardwareVersion'):
        details['hardwareVersion'] = recorder['hardwareVersion'][:96]
    return {'timestamp': int(timestamp), 'status': 'online',
            'collectionState': 'PARTIAL' if missing else 'COMPLETE',
            'collectionIssues': issues,
            'capabilities': {
                'storage': {'supported': True,
                            'present': bool(disks) if storage_known
                            else False,
                            'state': details['storageState']},
                'recording': {'state': 'UNKNOWN'}},
            'details': details, **_identity_fields(recorder)}


def build_observations(report, channel_map):
    """Mapped channels only; status unknown (config is not live proof)."""
    observations, unmapped = [], 0
    for channel in report.get('channels') or []:
        device_id = channel_map.get(channel.get('channelNumber'))
        if not device_id:
            unmapped += 1
            continue
        observations.append({
            'deviceId': device_id, 'status': 'unknown',
            'channelId': f"CH{channel['channelNumber']}",
            'channelNumber': channel['channelNumber'],
            'protocol': 'INTELBRAS_CGI',
            'recordingStatus':
                channel.get('recordingAvailability') or 'UNKNOWN',
            **_identity_fields(channel)})
    return observations, unmapped


def _sender(config, timeout=10):
    def send(path, payload):
        request = urllib.request.Request(
            f"{config['api_url']}{path}",
            data=json.dumps(payload).encode(), method='POST',
            headers={'Accept': 'application/json',
                     'Content-Type': 'application/json',
                     'User-Agent': f'PSOP-Intelbras-Adapter/{VERSION}',
                     'x-device-id': config['device_id'],
                     'x-device-key': config['device_key']})
        try:
            with urllib.request.urlopen(request, timeout=timeout) as resp:
                body = resp.read().decode()
                return json.loads(body) if body else {}
        except urllib.error.HTTPError as exc:
            exc.close()
            raise CollectorError(f'PSOP_API_HTTP_{int(exc.code)}') from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise CollectorError('PSOP_API_UNAVAILABLE') from None
    return send


def collect_once(config, transport=None, sender=None, guard_dir=None,
                 now=None):
    """One cycle. Summary carries counts/codes only, never identity."""
    now = time.time() if now is None else now
    send = sender or _sender(config)
    result = collect_snapshot(config['host'], config['port'],
                              config['username'], config['password'],
                              transport=transport, guard_dir=guard_dir,
                              now=now)
    report, error = result['report'], result['error']
    if error or not report or not (report.get('recorder') or {}).get('serial'):
        # Alive collector, unconfirmed recorder: never claim online.
        status = ('identity_unverified'
                  if error in ('LOGIN', 'LOCKED') or report
                  else 'unreachable')
        send('/telemetry/ingest', {
            'timestamp': int(now), 'status': status,
            'collectionState': 'FAILED',
            'collectionIssues': [{'code': 'COLLECTION_SOURCE_FAILED',
                                  'source': 'ADAPTER',
                                  'detail': 'recorder collection '
                                            f'{error or "INCOMPLETE"}'}],
            'details': {'reportsUnreachable': True}})
        return {'status': status, 'error': error or 'INCOMPLETE',
                'observationsSent': 0, 'unmappedChannels': 0}
    send('/telemetry/ingest',
         build_telemetry(report, result['missing'], now))
    observations, unmapped = build_observations(report,
                                                config['channel_map'])
    if observations:
        send('/telemetry/recorder-observations',
             {'timestamp': int(now), 'observations': observations})
    return {'status': 'online', 'error': None,
            'collectionState': 'PARTIAL' if result['missing']
            else 'COMPLETE',
            'storageState': report.get('storageState'),
            'channels': len(report.get('channels') or []),
            'observationsSent': len(observations),
            'unmappedChannels': unmapped}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--once', action='store_true')
    mode.add_argument('--watch', action='store_true')
    parser.add_argument('--interval', type=int, default=None)
    args = parser.parse_args(argv)
    try:
        config = load_config()
        interval = max(60, args.interval or int(
            os.environ.get('PSOP_COLLECT_INTERVAL', '300')))
        while True:
            try:
                summary = collect_once(config)
                print(json.dumps(summary), flush=True)
            except CollectorError as exc:
                print(f'collector: {exc}', file=sys.stderr, flush=True)
                if args.once:
                    return 1
            if args.once:
                return 0
            time.sleep(interval)
    except (CollectorError, SpecoError, ValueError) as exc:
        print(f'collector: {exc}', file=sys.stderr)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
