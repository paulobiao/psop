"""Intelbras (Dahua-family) HTTP CGI discovery parser. Pure parsing, no I/O.

Input is a mapping of endpoint name -> raw ``key=value`` response text, as
returned by read-only CGI calls (magicBox/configManager/storageDevice).
Output is the same ``psop.inventory.v1`` snapshot shape the Speco path
produces, so identity persistence, provenance and divergence handling are
reused unchanged. Nothing here logs, prints or invents identity: a field
the equipment did not report stays absent, and malformed serial/MAC values
are omitted by the shared validators in ``recorder_inventory``.
"""
import re

from asset_inventory import normalize
from recorder_inventory import valid_mac_address, valid_serial_number

_MAX_CHANNELS = 128
_MAX_DISKS = 32
_LINE = re.compile(r"^([A-Za-z0-9_.\[\]]+)=(.*)$")


def parse_kv(text):
    """Parse a Dahua-family CGI key=value body into a dict. Junk is dropped."""
    out = {}
    if not isinstance(text, str):
        return out
    for line in text.splitlines():
        match = _LINE.match(line.strip())
        if match:
            out[match.group(1)] = match.group(2).strip()
    return out


def _text(value, limit=96):
    if isinstance(value, str) and value.strip() and value.strip().lower() not in (
            "unknown", "n/a", "null", "-"):
        return value.strip()[:limit]
    return None


def _indexed(kv, pattern):
    """Collect {index: {field: value}} for keys like table.X[3].Name."""
    rows = {}
    for key, value in kv.items():
        match = re.match(pattern, key)
        if match:
            rows.setdefault(int(match.group(1)), {})[match.group(2)] = value
    return rows


def _recorder(responses):
    system = parse_kv(responses.get("magicBox.getSystemInfo"))
    device_type = parse_kv(responses.get("magicBox.getDeviceType"))
    software = parse_kv(responses.get("magicBox.getSoftwareVersion"))
    vendor = parse_kv(responses.get("magicBox.getVendor"))
    network = parse_kv(responses.get("configManager.Network"))
    recorder = {
        # Only a vendor the equipment itself reported counts as a report;
        # choosing this adapter does not make brand a collected fact.
        "manufacturer": _text(vendor.get("vendor") or system.get("vendor")),
        "model": _text(device_type.get("type") or system.get("deviceType")),
        "serial": valid_serial_number(system.get("serialNumber")),
        "firmware": _text(software.get("version") or system.get("softwareVersion")),
        "hardwareVersion": _text(system.get("hardwareVersion")),
        "name": _text(system.get("deviceName") or system.get("machineName")),
        "mac": valid_mac_address(network.get("table.Network.eth0.PhysicalAddress")
                                 or network.get("PhysicalAddress")),
    }
    return normalize(recorder)


def _channels(responses):
    titles = _indexed(parse_kv(responses.get("configManager.ChannelTitle")),
                      r"table\.ChannelTitle\[(\d+)\]\.(\w+)$")
    remote = _indexed(parse_kv(responses.get("configManager.RemoteDevice")),
                      r"table\.RemoteDevice\[(\d+)\]\.(\w+)$")
    channels = []
    for index in sorted(set(titles) | set(remote))[:_MAX_CHANNELS]:
        title, dev = titles.get(index, {}), remote.get(index, {})
        channel = {
            "manufacturer": _text(dev.get("Vendor") or dev.get("vendor")),
            "model": _text(dev.get("DeviceType") or dev.get("Type")),
            "serial": valid_serial_number(dev.get("SerialNo") or dev.get("SerialNumber")),
            "mac": valid_mac_address(dev.get("Mac") or dev.get("MAC")),
            "channelNumber": index + 1,  # CGI tables are 0-based
            "name": _text(title.get("Name")),
            "ip": _text(dev.get("Address") or dev.get("IP")),
            "firmware": _text(dev.get("SoftwareVersion")),
            "online": None,  # titles/config do not prove a live channel
            "recordingAvailability": "UNKNOWN",
        }
        channels.append(normalize(channel))
    return channels


def _disks(responses):
    kv = parse_kv(responses.get("storageDevice.getDeviceAllInfo"))
    rows = _indexed(kv, r"(?:list|table\.Storage)\[(\d+)\]\.(\w+)$")
    disks = []
    for index in sorted(rows)[:_MAX_DISKS]:
        row = rows[index]
        disk = {
            "manufacturer": None,
            "model": _text(row.get("Model") or row.get("model")),
            "serial": valid_serial_number(row.get("SerialNo") or row.get("SerialNumber")),
            "slotIndex": index,
            "interfaceType": _text(row.get("Interface") or row.get("interface")),
            "sizeRaw": _text(row.get("TotalBytes") or row.get("Capacity")),
            "freeSpaceRaw": _text(row.get("FreeBytes") or row.get("RemainSpace")),
            "status": _text(row.get("State") or row.get("Status")),
        }
        disks.append(normalize(disk))
    return disks


def snapshot(responses, *, observed_at_epoch=None):
    """Build a psop.inventory.v1 snapshot from raw CGI responses.

    ``storageState`` is UNKNOWN when the storage endpoint did not answer:
    absence of an answer is never reported as absence of disks.
    """
    if not isinstance(responses, dict):
        responses = {}
    storage_answered = "storageDevice.getDeviceAllInfo" in responses
    return {
        "schema": "psop.inventory.v1",
        "source": "INTELBRAS_CGI_REPORT",
        "observedAtEpoch": observed_at_epoch,
        "recorder": _recorder(responses),
        "channels": _channels(responses),
        "storageState": "REPORTED" if storage_answered else "UNKNOWN",
        "disks": _disks(responses) if storage_answered else [],
        "neighbors": None,
    }
