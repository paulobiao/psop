"""Bounded operational projection for the existing telemetry snapshot.

Identity policy: serial numbers and MAC addresses delivered by a source
(recorder report or device enrichment) are carried to the organization-scoped
API so they can persist inside the organization. They are never inferred,
never logged or printed, and malformed values are omitted instead of
failing the heartbeat.
"""
import json
import math
import re
from asset_inventory import normalize

_SERIAL_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
_MAC_RE = re.compile(r"(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}")
_PLACEHOLDERS = {"UNKNOWN", "N/A", "NONE", "NULL", "-"}
_NOT_A_MANUFACTURER = _PLACEHOLDERS | {"ONVIF", "RTSP"}


def valid_serial_number(value):
    """Source-delivered serial, or None when absent/malformed.

    Never truncated: a shortened serial would be a different identity, so
    anything over the 64-character contract limit is omitted.
    """
    if not isinstance(value, str):
        return None
    serial = value.strip()
    if (not serial or len(serial) > 64 or serial.upper() in _PLACEHOLDERS
            or not serial.strip("0") or not _SERIAL_RE.fullmatch(serial)):
        return None
    return serial


def valid_mac_address(value):
    """Source-delivered MAC as AA:BB:CC:DD:EE:FF, or None when malformed."""
    if not isinstance(value, str):
        return None
    mac = value.strip()
    if not _MAC_RE.fullmatch(mac):
        return None
    parts = mac.replace("-", ":").upper().split(":")
    first = int(parts[0], 16)
    if first & 1 or not any(int(part, 16) for part in parts):
        return None
    return ":".join(parts)


def meaningful_manufacturer(value):
    """A reported manufacturer label, or None for protocol/placeholder text."""
    if not isinstance(value, str):
        return None
    label = value.strip()
    if not label or label.upper() in _NOT_A_MANUFACTURER:
        return None
    return label[:120]


def manufacturer_identity(item):
    """Manufacturer plus its source, inferring only from an exact model.

    Priority: a meaningful recorder-reported label, then a label the device
    itself reported (enrichment), then any other recorder-reported label,
    then the exact-model catalog. The result always carries a source;
    ``manufacturer`` is None only when the source is ``UNKNOWN``.
    """
    reported = meaningful_manufacturer(item.get("manufacturerReported"))
    device = None
    if item.get("manufacturerSource") == "DEVICE_REPORT":
        device = meaningful_manufacturer(item.get("manufacturer"))
    # A label already marked inferred/unknown is not a recorder report;
    # let the exact-model catalog re-derive it instead of relabeling it.
    plain = None
    if item.get("manufacturerSource") not in ("INFERRED_FROM_MODEL", "UNKNOWN"):
        plain = meaningful_manufacturer(item.get("manufacturer"))
    camera_maker = meaningful_manufacturer(item.get("cameraMaker"))
    if reported:
        label, source = reported, "RECORDER_REPORT"
    elif device:
        label, source = device, "DEVICE_REPORT"
    elif plain:
        label, source = plain, "RECORDER_REPORT"
    elif camera_maker:
        label, source = camera_maker, "DEVICE_REPORT"
    else:
        label, source = None, None
    normalized = normalize({"manufacturer": label, "model": item.get("model")})
    manufacturer = normalized["manufacturer"]
    if isinstance(manufacturer, str):
        manufacturer = manufacturer.strip()[:120] or None
    return {
        "manufacturer": manufacturer,
        "manufacturerSource": source if label else normalized["manufacturerSource"],
    }


def _text(value):
    if isinstance(value, str) and value.strip():
        return value.strip()[:96]
    return None


def _identity(item):
    return {"model": _text(item.get("model")), **manufacturer_identity(item)}


def _space(value):
    if type(value) in (float, int) and 0 <= value <= 2**53 - 1 and math.isfinite(value):
        return value
    return None


def _index(value):
    return value if type(value) is int and 1 <= value <= 65535 else None


def _channels(result, sources):
    items = result.get("channels")
    if "queryDevList" not in sources or not isinstance(items, list) or len(items) > 128:
        return None
    seen = set()
    rows = []
    for item in items:
        if not isinstance(item, dict):
            return None
        number = _index(item.get("channelNumber"))
        if not number or number in seen:
            return None
        seen.add(number)
        online = item.get("online")
        recording = item.get("recordingAvailability")
        row = {
            **_identity(item), "channelNumber": number, "poeIndex": _index(item.get("poeIndex")),
            "firmware": _text(item.get("firmware")),
            "online": online if type(online) is bool and result.get("statusSourceAvailable") is True else None,
            "recordingAvailability": recording if recording in
                ("AVAILABLE", "ABNORMAL", "NOT_AVAILABLE_NO_STORAGE") else "UNKNOWN",
        }
        serial = valid_serial_number(item.get("serial") or item.get("serialNumber"))
        if serial:
            row["serialNumber"] = serial
        mac = valid_mac_address(item.get("mac") or item.get("macAddress"))
        if mac:
            row["macAddress"] = mac
        rows.append(row)
    return rows


def _disks(result, sources):
    storage = result.get("storage")
    if "queryStorageDevInfo" not in sources or not isinstance(storage, dict):
        return None
    items = storage.get("disks")
    if not isinstance(items, list) or len(items) > 32:
        return None
    if storage.get("state") != ("PRESENT" if items else "NOT_INSTALLED"):
        return None
    if any(not isinstance(d, dict) for d in items):
        return None
    rows = []
    for d in items:
        row = {**_identity(d), "slotIndex": _index(d.get("slotIndex")),
               "interfaceType": _text(d.get("interfaceType")), "status": _text(d.get("status")),
               "sizeRaw": _space(d.get("sizeRaw")), "freeSpaceRaw": _space(d.get("freeSpaceRaw"))}
        serial = valid_serial_number(d.get("serial") or d.get("serialNumber"))
        if serial:
            row["serialNumber"] = serial
        rows.append(row)
    return rows


def projection(result):
    if result.get("recorderReachable") is not True:
        return None
    sources = result.get("coreSourcesSucceeded")
    if not isinstance(sources, list):
        return None
    report = {"schema": "psop.recorder.v1", "observedAtEpoch": result["observedAtEpoch"],
              "channels": _channels(result, sources), "disks": _disks(result, sources)}
    # Preserve heartbeat delivery even if a future model reports oversized metadata.
    return report if len(json.dumps(report, allow_nan=False)) <= 32768 else None
