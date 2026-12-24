"""Persisted automatic identity: serial/MAC/manufacturer, gateway side.

Policy: identity a source delivered persists only inside the organization
(API delivery), is never inferred (brand inference from an exact model is
labeled), never logged/printed, and malformed values are omitted without
dropping the heartbeat.
"""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from xml.etree.ElementTree import fromstring

DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DIR))

import speco_n8nrl as adapter
from child_device_discovery import (
    ChildDeviceDiscoveryEngine,
    DeviceEnrichmentResult,
    HikvisionIsapiProvider,
)
from recorder_inventory import (
    manufacturer_identity,
    projection,
    valid_mac_address,
    valid_serial_number,
)
from speco_n8nrl import (
    SpecoNRLClient,
    build_psop_recorder_observations,
    enrich_discovered_children,
)
from test_speco_watch_recovery import (
    MAPPING_EMPTY,
    MAPPING_WITH_CHILD,
    CapturingApi,
    reachable_result,
)

SERIAL = "CAM-SERIAL-1"
MAC = "AA:BB:CC:DD:EE:FF"


class ValidationTests(unittest.TestCase):
    def test_serial_present_and_absent(self):
        self.assertEqual(valid_serial_number(" ABC-123_x.y "), "ABC-123_x.y")
        self.assertIsNone(valid_serial_number(None))
        self.assertIsNone(valid_serial_number(""))
        self.assertIsNone(valid_serial_number(12345))

    def test_serial_malformed_omitted(self):
        for value in ("has space", "slash/serial", ".leading", "-leading",
                      "unknown", "N/A", "000000", "A" * 65):
            self.assertIsNone(valid_serial_number(value), value)
        self.assertEqual(valid_serial_number("A" * 64), "A" * 64)

    def test_mac_normalized_and_malformed_omitted(self):
        self.assertEqual(valid_mac_address("aa-bb-cc-dd-ee-ff"), MAC)
        self.assertEqual(valid_mac_address("aa:bb:cc:dd:ee:ff"), MAC)
        for value in (None, "", "private", "AA:BB:CC:DD:EE",
                      "AA:BB:CC:DD:EE:GG", "00:00:00:00:00:00",
                      "01:00:5E:00:00:01", "FF:FF:FF:FF:FF:FF"):
            self.assertIsNone(valid_mac_address(value), value)


class ManufacturerIdentityTests(unittest.TestCase):
    def test_reported_label_wins(self):
        identity = manufacturer_identity(
            {"manufacturerReported": "Acme", "model": "N8NRL"})
        self.assertEqual(identity, {"manufacturer": "Acme",
                                    "manufacturerSource": "RECORDER_REPORT"})

    def test_inferred_from_exact_model_is_labeled(self):
        identity = manufacturer_identity(
            {"manufacturerReported": "ONVIF", "model": "DS-2CD2123G0-I"})
        self.assertEqual(identity, {"manufacturer": "Hikvision",
                                    "manufacturerSource": "INFERRED_FROM_MODEL"})

    def test_unknown_brand(self):
        identity = manufacturer_identity(
            {"manufacturerReported": "ONVIF", "model": "WHATEVER-1"})
        self.assertEqual(identity, {"manufacturer": None,
                                    "manufacturerSource": "UNKNOWN"})

    def test_device_report_and_recorder_priority(self):
        identity = manufacturer_identity(
            {"manufacturer": "Hikvision", "manufacturerSource": "DEVICE_REPORT",
             "manufacturerReported": "ONVIF", "model": "WHATEVER-1"})
        self.assertEqual(identity["manufacturerSource"], "DEVICE_REPORT")
        identity = manufacturer_identity(
            {"manufacturer": "Hikvision", "manufacturerSource": "DEVICE_REPORT",
             "manufacturerReported": "Acme", "model": "WHATEVER-1"})
        self.assertEqual(identity, {"manufacturer": "Acme",
                                    "manufacturerSource": "RECORDER_REPORT"})

    def test_inferred_label_is_not_relabeled_as_report(self):
        identity = manufacturer_identity(
            {"manufacturer": "Hikvision",
             "manufacturerSource": "INFERRED_FROM_MODEL",
             "model": "DS-2CD2123G0-I"})
        self.assertEqual(identity["manufacturerSource"], "INFERRED_FROM_MODEL")

    def test_manufacturer_truncated_to_contract(self):
        identity = manufacturer_identity({"manufacturer": "M" * 200})
        self.assertEqual(len(identity["manufacturer"]), 120)


def inventory_result(channel, disk):
    data = reachable_result(observed=1700000000)
    data["channels"] = [channel]
    data["storage"]["disks"] = [disk]
    return data


class ProjectionIdentityTests(unittest.TestCase):
    def channel(self, **extra):
        return dict(channelNumber=1, online=True, model="DS-2CD2122FWD-IS",
                    recordingAvailability="AVAILABLE", **extra)

    def disk(self, **extra):
        return dict(model="ST1000LM035-1RK172", sizeRaw=100,
                    freeSpaceRaw=25, status="read/write", **extra)

    def test_absent_identity_stays_absent(self):
        report = projection(inventory_result(self.channel(), self.disk()))
        self.assertNotIn("serialNumber", report["channels"][0])
        self.assertNotIn("macAddress", report["channels"][0])
        self.assertNotIn("serialNumber", report["disks"][0])

    def test_malformed_identity_omitted_row_kept(self):
        report = projection(inventory_result(
            self.channel(serial="bad serial!", mac="not-a-mac"),
            self.disk(serial="also/bad")))
        self.assertEqual(len(report["channels"]), 1)
        self.assertNotIn("serialNumber", report["channels"][0])
        self.assertNotIn("macAddress", report["channels"][0])
        self.assertNotIn("serialNumber", report["disks"][0])

    def test_device_report_source_preserved(self):
        report = projection(inventory_result(
            self.channel(manufacturer="Hikvision",
                         manufacturerSource="DEVICE_REPORT",
                         manufacturerReported="ONVIF",
                         serial=SERIAL, mac=MAC.lower()),
            self.disk(serial="DISK-SERIAL-1")))
        row = report["channels"][0]
        self.assertEqual(row["manufacturerSource"], "DEVICE_REPORT")
        self.assertEqual(row["serialNumber"], SERIAL)
        self.assertEqual(row["macAddress"], MAC)
        self.assertEqual(report["disks"][0]["serialNumber"], "DISK-SERIAL-1")


class RecorderPayloadTests(unittest.TestCase):
    def send(self, recorder):
        data = reachable_result(observed=1700000000)
        data["recorder"] = recorder
        api = CapturingApi()
        api.send_recorder(data)
        return api.online_posts[0]

    def test_inferred_brand_and_source_serial(self):
        payload = self.send({"model": "N8NRL", "firmware": "1.0",
                             "serial": "REC-SERIAL-1"})
        self.assertEqual(payload["manufacturer"], "Speco Technologies")
        self.assertEqual(payload["manufacturerSource"], "INFERRED_FROM_MODEL")
        self.assertEqual(payload["serialNumber"], "REC-SERIAL-1")
        self.assertNotIn("macAddress", payload)

    def test_reported_brand_and_mac(self):
        payload = self.send({"model": "N8NRL", "manufacturer": "Acme",
                             "mac": MAC.lower()})
        self.assertEqual(payload["manufacturer"], "Acme")
        self.assertEqual(payload["manufacturerSource"], "RECORDER_REPORT")
        self.assertEqual(payload["macAddress"], MAC)
        self.assertNotIn("serialNumber", payload)

    def test_unknown_brand_and_malformed_identity_omitted(self):
        payload = self.send({"model": "WHATEVER-1", "serial": "bad serial",
                             "macAddress": "nope"})
        self.assertEqual(payload["status"], "online")
        self.assertNotIn("manufacturer", payload)
        self.assertEqual(payload["manufacturerSource"], "UNKNOWN")
        self.assertNotIn("serialNumber", payload)
        self.assertNotIn("macAddress", payload)

    def test_query_basic_cfg_identity_only_with_local_inventory(self):
        client = SpecoNRLClient("localhost")
        client._request = lambda *args: fromstring(
            "<r><content><model>N8NRL</model>"
            "<manufacturer>Acme</manufacturer>"
            "<serialNo>REC-SERIAL-1</serialNo></content></r>")
        self.assertNotIn("serial", client.query_basic_cfg())
        client.local_inventory = True
        recorder = client.query_basic_cfg()
        self.assertEqual(recorder["serial"], "REC-SERIAL-1")
        self.assertEqual(recorder["manufacturer"], "Acme")


def observation_result(channel):
    return {
        "statusSourceAvailable": True,
        "onlineChannelIds": ["channel-1"],
        "channels": [channel],
    }


def channel_row(**extra):
    return {**dict(channelId="channel-1", channelNumber=1,
                individualVerification="RECORDER_VERIFIED",
                operationalState="ONLINE", protocol="ONVIF",
                model="DS-2CD2122FWD-IS", firmware="1.0",
                recordingAvailability="AVAILABLE", recordingStreams=[]),
            **extra}


class ObservationIdentityTests(unittest.TestCase):
    def observe(self, channel, mapping=MAPPING_WITH_CHILD):
        observations, _ = build_psop_recorder_observations(
            observation_result(channel), mapping)
        return observations[0]

    def test_identity_fields_present(self):
        observation = self.observe(channel_row(
            manufacturerReported="ONVIF", serial=SERIAL, mac=MAC.lower()))
        self.assertEqual(observation["manufacturer"], "Hikvision")
        self.assertEqual(observation["manufacturerSource"],
                         "INFERRED_FROM_MODEL")
        self.assertEqual(observation["serialNumber"], SERIAL)
        self.assertEqual(observation["macAddress"], MAC)

    def test_absent_and_malformed_identity(self):
        observation = self.observe(channel_row(model="WHATEVER-1"))
        self.assertNotIn("manufacturer", observation)
        self.assertEqual(observation["manufacturerSource"], "UNKNOWN")
        self.assertNotIn("serialNumber", observation)
        self.assertNotIn("macAddress", observation)
        observation = self.observe(channel_row(serial="bad serial",
                                               mac="bad"))
        self.assertNotIn("serialNumber", observation)
        self.assertNotIn("macAddress", observation)

    def test_synthetic_offline_has_no_identity(self):
        mapping = {"recorder": {"deviceId": "rec"},
                   "channels": {"channel-9": {"deviceId": "dev-9",
                                              "channelNumber": 9}}}
        observations, _ = build_psop_recorder_observations(
            {"statusSourceAvailable": True, "onlineChannelIds": [],
             "channels": [], "poe": {"ports": []}}, mapping)
        self.assertEqual(observations[0]["status"], "offline")
        for key in ("manufacturer", "manufacturerSource",
                    "serialNumber", "macAddress"):
            self.assertNotIn(key, observations[0])


def enrich(channel, xml):
    engine = ChildDeviceDiscoveryEngine(
        providers=[HikvisionIsapiProvider(fetcher=lambda *_: xml)])
    result = {"channels": [channel], "optionalGaps": []}
    enriched = enrich_discovered_children(
        result, recorder_host="192.0.2.20",
        local_env={"PSOP_HIKVISION_USERNAME": "monitor",
                   "PSOP_HIKVISION_PASSWORD": "secret"},
        timeout=3.0, engine=engine)
    return enriched["channels"][0]


def device_xml(serial=SERIAL, mac=MAC, maker="Hikvision"):
    return (f"<DeviceInfo><model>DS-2CD2123G0-I</model>"
            f"<serialNumber>{serial}</serialNumber>"
            f"<macAddress>{mac}</macAddress>"
            f"<manufacturer>{maker}</manufacturer>"
            f"<firmwareVersion>V5.6.6</firmwareVersion></DeviceInfo>"
            ).encode()


class EnrichmentIdentityTests(unittest.TestCase):
    def row(self, **extra):
        return {**dict(channelId="channel-1", name="Cam 1",
                    model="DS-2CD2123G0-I", manufacturerReported="ONVIF",
                    protocol="ONVIF", poePortReported=59101,
                    firmware=None), **extra}

    def test_isapi_identity_applied_to_channel(self):
        channel = enrich(self.row(), device_xml())
        self.assertEqual(channel["serial"], SERIAL)
        self.assertEqual(channel["serialSource"], "HIKVISION_ISAPI")
        self.assertEqual(channel["mac"], MAC.lower())
        self.assertEqual(channel["macSource"], "HIKVISION_ISAPI")
        self.assertEqual(channel["manufacturer"], "Hikvision")
        self.assertEqual(channel["manufacturerSource"], "DEVICE_REPORT")
        self.assertEqual(channel["cameraMaker"], "Hikvision")
        # Discovery/public surface stays free of serial/MAC.
        self.assertNotIn(SERIAL, json.dumps(channel["discovery"]))
        self.assertNotIn(MAC, json.dumps(channel["discovery"]).upper())

    def test_reported_manufacturer_not_overwritten_by_maker(self):
        channel = enrich(self.row(manufacturerReported="Acme"),
                         device_xml())
        self.assertEqual(channel["manufacturerReported"], "Acme")
        self.assertNotIn("manufacturer", channel)
        self.assertEqual(channel["cameraMaker"], "Hikvision")

    def test_malformed_enrichment_identity_omitted(self):
        channel = enrich(self.row(), device_xml(serial="bad serial!",
                                                mac="nope", maker="ONVIF"))
        self.assertNotIn("serial", channel)
        self.assertNotIn("mac", channel)
        self.assertNotIn("manufacturer", channel)
        self.assertNotIn("cameraMaker", channel)

    def test_device_serial_replaces_recorder_report_serial(self):
        channel = enrich(self.row(serial="RECORDER-SERIAL"), device_xml())
        self.assertEqual(channel["serial"], SERIAL)

    def test_enrichment_repr_and_public_dict_hide_identity(self):
        result = DeviceEnrichmentResult(
            "HIKVISION_ISAPI", "ENRICHED", serial=SERIAL, mac=MAC,
            maker="Hikvision")
        self.assertNotIn(SERIAL, repr(result))
        self.assertNotIn(MAC, repr(result))
        self.assertNotIn(SERIAL, json.dumps(result.public_dict()))
        self.assertNotIn(MAC, json.dumps(result.public_dict()))


class NoIdentityInLogsTests(unittest.TestCase):
    def test_redacted_for_print(self):
        result = {"recorder": {"serial": "REC-SERIAL-1", "model": "N8NRL"},
                  "channels": [{"serial": SERIAL, "mac": MAC,
                                "note": f"echo {SERIAL} {MAC.lower()}"}],
                  "errors": [{"error": "failed REC-SERIAL-1"}]}
        printed = json.dumps(adapter._redacted_for_print(result))
        self.assertNotIn("REC-SERIAL-1", printed)
        self.assertNotIn(SERIAL, printed)
        self.assertNotIn(MAC, printed.upper())
        self.assertIn("N8NRL", printed)

    def test_collection_issues_scrub_identity(self):
        data = reachable_result(observed=1700000000)
        data["recorder"] = {"model": "N8NRL", "serial": "REC-SERIAL-1"}
        data["errors"] = [{"source": "queryBasicCfg",
                           "error": "echo REC-SERIAL-1"}]
        api = CapturingApi()
        api.send_recorder(data)
        payload = api.online_posts[0]
        self.assertEqual(payload["serialNumber"], "REC-SERIAL-1")
        self.assertNotIn("REC-SERIAL-1",
                         json.dumps(payload["collectionIssues"]))

    def test_watch_log_line_has_no_identity(self):
        data = reachable_result(observed=1700000000)
        data["recorder"] = {"model": "N8NRL", "serial": "REC-SERIAL-1"}
        lines = []
        adapter.run_watch_loop(
            object(), CapturingApi(), MAPPING_EMPTY,
            recorder_host="h", local_env={}, timeout=1.0,
            credentials=(None, None), interval=30.0,
            collect_fn=lambda *_a, **_k: data,
            sleep_fn=lambda _s: None, log_fn=lines.append, max_ticks=1)
        self.assertTrue(lines)
        self.assertNotIn("REC-SERIAL-1", "\n".join(lines))


if __name__ == "__main__":
    unittest.main()
