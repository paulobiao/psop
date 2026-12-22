from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from speco_n8nrl import recorder_recording_state  # noqa: E402
from test_speco_watch_recovery import CapturingApi, reachable_result  # noqa: E402


class RecordingEvidenceTests(unittest.TestCase):
    def test_recording_state_from_channels(self):
        ch = lambda s: {"recordingAvailability": s}  # noqa: E731
        self.assertEqual(recorder_recording_state("NOT_INSTALLED", [ch("AVAILABLE")]), "NOT_AVAILABLE_NO_STORAGE")
        self.assertEqual(recorder_recording_state("PRESENT", [ch("AVAILABLE"), ch("ABNORMAL")]), "ABNORMAL")
        self.assertEqual(recorder_recording_state("PRESENT", [ch("AVAILABLE"), ch("AVAILABLE")]), "AVAILABLE")
        self.assertEqual(recorder_recording_state("PRESENT", [ch("AVAILABLE"), ch("UNKNOWN")]), "UNKNOWN")
        self.assertEqual(recorder_recording_state("PRESENT", []), "UNKNOWN")

    def test_heartbeat_carries_disk_space_and_liveness_contract(self):
        api = CapturingApi()
        result = reachable_result(observed=1000)
        result["storage"]["disks"] = [{"sizeRaw": 1000.0, "freeSpaceRaw": 400.0}, {"sizeRaw": 500.0, "freeSpaceRaw": 100.0}]
        api.send_recorder(result)
        details = api.online_posts[0]["details"]
        self.assertEqual((details["diskSizeRaw"], details["diskFreeRaw"]), (1500.0, 500.0))
        self.assertTrue(details["reportsUnreachable"])


if __name__ == "__main__":
    unittest.main()
