import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import psop_gateway as gw

HOST = "192.0.2.10"
MAC = "a0:9f:10:0a:15:e6"
ENTRY = f"? ({HOST}) at a0:9f:10:a:15:e6 on en0 ifscope [ethernet]"
ROUTE = "interface: en0\nflags: <UP,HOST,LLINFO>"

def output(text):
    return Mock(stdout=text, returncode=0)

class MacNeighborTests(unittest.TestCase):
    def test_scoped_cache_fallback(self):
        with patch.object(gw.subprocess, "run", side_effect=[
                output(ROUTE), output("no entry"), output(ENTRY)]) as run:
            self.assertEqual(gw._macos_lookup(HOST, 2)[0], MAC)
            self.assertEqual(run.call_args_list[1].args[0], ["/usr/sbin/arp", "-n", HOST])

    def test_wrong_ip_interface_incomplete_and_conflict(self):
        for entry in (ENTRY.replace(HOST, "192.0.2.101"), ENTRY.replace("en0", "en1"),
                      f"? ({HOST}) at (incomplete) on en0",
                      ENTRY + "\n" + ENTRY.replace("a0:", "b0:")):
            with patch.object(gw.subprocess, "run", side_effect=[
                    output(ROUTE), output(entry), output(entry)]):
                self.assertIsNone(gw._macos_lookup(HOST, 2)[0])

    def test_routed_target(self):
        with patch.object(gw.subprocess, "run", return_value=output("interface: en0\nflags: <UP,GATEWAY>")) as run:
            self.assertIsNone(gw._macos_lookup(HOST, 2)[0])
            self.assertEqual(run.call_count, 1)

    def test_different_mac_fails(self):
        probe = gw.ProbeConfig("test", "icmp", HOST, expected_mac=MAC)
        with patch.object(gw.platform, "system", return_value="Darwin"), patch.object(
                gw.subprocess, "run", side_effect=[output(""), output(ROUTE),
                                                    output(ENTRY.replace("a0:", "b0:"))]):
            self.assertFalse(gw.probe_icmp(probe, 2).success)

    def test_diagnose_preserves_queue(self):
        store = Mock()
        store.count.return_value = 1
        gateway = gw.EdgeGateway(Mock(), None, store)
        with patch.object(gateway, "diagnose", return_value=("OFFLINE", [])):
            self.assertEqual(gateway.run_cycle()["delivery"], "DIAGNOSTIC_ONLY")
        store.delete.assert_not_called()
        store.save.assert_not_called()

    def test_darwin_uses_shared_resolver(self):
        probe = gw.ProbeConfig("test", "icmp", HOST, expected_mac=MAC)
        with patch.object(gw.platform, "system", return_value="Darwin"), patch.object(
                gw.subprocess, "run", return_value=output("")) as run, patch.object(
                gw, "resolve_neighbor_mac", return_value=MAC) as resolve:
            self.assertTrue(gw.probe_icmp(probe, 2).success)
            resolve.assert_called_once()
            self.assertEqual(run.call_count, 1)

    def test_missing_route_keeps_diagnostic_and_rejects_identity(self):
        probe = gw.ProbeConfig("test", "icmp", HOST, expected_mac=MAC)
        with patch.object(gw.platform, "system", return_value="Darwin"), patch.object(
                gw.subprocess, "run", return_value=output("")):
            result = gw.probe_icmp(probe, 2)
            self.assertFalse(result.success)
            self.assertIn("route interface unknown", result.detail)

    def test_identity_issue_is_delivered_without_replaying_positive(self):
        for mac, issue in [(None, "IDENTITY_UNVERIFIED"), ("00:11:22:33:44:55", "IDENTITY_MISMATCH")]:
            probe = gw.ProbeConfig("test", "icmp", HOST, expected_mac=MAC)
            config = gw.GatewayConfig("http://test.invalid", "id", "lorex", 30, 2,
                                      None, None, Path("unused"), (probe,))
            api, store = Mock(), Mock()
            api.send.return_value = {"connectivity": {"state": "UNKNOWN"}}
            store.load.return_value = {"status": "online"}
            store.count.return_value = 0
            with patch.object(gw, "resolve_neighbor_mac", return_value=mac), patch.object(
                    gw.subprocess, "run", return_value=output("")):
                cycle = gw.EdgeGateway(config, api, store).run_cycle()
            self.assertEqual(cycle["state"], issue)
            self.assertEqual(cycle["delivery"], "DELIVERED")
            api.send.assert_called_once()
            body = api.send.call_args.args[0]
            self.assertEqual(body["status"], issue.lower())
            self.assertEqual(body["collectionState"], "PARTIAL")
            self.assertNotIn(MAC, str(body))
            self.assertNotIn(HOST, str(body))
