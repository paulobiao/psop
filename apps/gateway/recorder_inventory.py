"""Bounded operational projection for the existing telemetry snapshot."""
import json
import math
from asset_inventory import normalize


def _text(value):
    if isinstance(value, str) and value.strip():
        return value.strip()[:96]
    return None


def _identity(item):
    normalized = normalize({"manufacturer": _text(item.get("manufacturer")) or
                            _text(item.get("manufacturerReported")), "model": _text(item.get("model"))})
    return {key: normalized[key] for key in ("model", "manufacturer", "manufacturerSource")}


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
        rows.append({
            **_identity(item), "channelNumber": number, "poeIndex": _index(item.get("poeIndex")),
            "firmware": _text(item.get("firmware")),
            "online": online if type(online) is bool and result.get("statusSourceAvailable") is True else None,
            "recordingAvailability": recording if recording in
                ("AVAILABLE", "ABNORMAL", "NOT_AVAILABLE_NO_STORAGE") else "UNKNOWN",
        })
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
    return [{**_identity(d), "slotIndex": _index(d.get("slotIndex")),
             "interfaceType": _text(d.get("interfaceType")), "status": _text(d.get("status")),
             "sizeRaw": _space(d.get("sizeRaw")), "freeSpaceRaw": _space(d.get("freeSpaceRaw"))}
            for d in items]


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
