import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from intelbras_cgi import parse_kv, snapshot

FIXTURE = {
    "magicBox.getSystemInfo": (
        "serialNumber=ABC123456789\ndeviceType=MHDX-0000\n"
        "hardwareVersion=1.0\ndeviceName=Loja\n"),
    "magicBox.getDeviceType": "type=MHDX-0000\n",
    "magicBox.getSoftwareVersion": "version=4.000.0000000.0\n",
    "magicBox.getVendor": "vendor=Intelbras\n",
    "configManager.Network": "table.Network.eth0.PhysicalAddress=00:11:22:33:44:55\n",
    "configManager.ChannelTitle": (
        "table.ChannelTitle[0].Name=Entrada\ntable.ChannelTitle[1].Name=Caixa\n"),
    "configManager.RemoteDevice": (
        "table.RemoteDevice[0].Vendor=Intelbras\n"
        "table.RemoteDevice[0].DeviceType=IP-0000\n"
        "table.RemoteDevice[0].SerialNo=CAM987654321\n"
        "table.RemoteDevice[0].Address=192.0.2.10\n"),
    "storageDevice.getDeviceAllInfo": (
        "list[0].Model=ST1000\nlist[0].SerialNo=WD-12345\n"
        "list[0].TotalBytes=1000204886016\nlist[0].State=Normal\n"),
}


class IntelbrasCgiTest(unittest.TestCase):
    def test_full_fixture_discovers_identity_channels_and_disk(self):
        snap = snapshot(FIXTURE, observed_at_epoch=1)
        self.assertEqual(snap["source"], "INTELBRAS_CGI_REPORT")
        recorder = snap["recorder"]
        self.assertEqual(recorder["manufacturer"], "Intelbras")
        self.assertEqual(recorder["model"], "MHDX-0000")
        self.assertEqual(recorder["serial"], "ABC123456789")
        self.assertEqual(recorder["firmware"], "4.000.0000000.0")
        self.assertEqual(recorder["mac"], "00:11:22:33:44:55")
        self.assertEqual([c["channelNumber"] for c in snap["channels"]], [1, 2])
        self.assertEqual(snap["channels"][0]["name"], "Entrada")
        self.assertEqual(snap["channels"][0]["serial"], "CAM987654321")
        self.assertIsNone(snap["channels"][0]["online"])  # config != live proof
        self.assertEqual(snap["storageState"], "REPORTED")
        self.assertEqual(snap["disks"][0]["serial"], "WD-12345")

    def test_missing_storage_answer_is_unknown_not_empty(self):
        responses = {k: v for k, v in FIXTURE.items() if "storage" not in k}
        snap = snapshot(responses)
        self.assertEqual(snap["storageState"], "UNKNOWN")
        self.assertEqual(snap["disks"], [])

    def test_absent_and_malformed_identity_stays_absent(self):
        snap = snapshot({"magicBox.getSystemInfo": "serialNumber=UNKNOWN\n",
                         "configManager.Network": "PhysicalAddress=zz:zz\n"})
        self.assertIsNone(snap["recorder"]["serial"])
        self.assertIsNone(snap["recorder"]["mac"])
        self.assertIsNone(snap["recorder"]["manufacturer"])

    def test_parse_kv_drops_junk(self):
        self.assertEqual(parse_kv("a=1\n<html>nope\nb =2\n"), {"a": "1"})


if __name__ == "__main__":
    unittest.main()
