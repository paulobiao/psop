import os
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import psop_gateway as gw
import speco_n8nrl as speco


class ValidateApiUrlTest(unittest.TestCase):
    def test_https_remote_accepted(self):
        self.assertEqual(
            gw.validate_api_url("https://api.example.com/api/v1/"),
            "https://api.example.com/api/v1",
        )
        self.assertEqual(
            speco.validate_api_url("https://api.example.com/api/v1"),
            "https://api.example.com/api/v1",
        )

    def test_http_loopback_accepted_for_lab(self):
        for url in (
            "http://127.0.0.1:3100/api/v1",
            "http://localhost:3100/api/v1",
            "http://[::1]:3100/api/v1",
        ):
            self.assertEqual(gw.validate_api_url(url), url)
            self.assertEqual(speco.validate_api_url(url), url)

    def test_http_remote_refused(self):
        for url in (
            "http://api.example.com/api/v1",
            "http://192.168.0.10:3100/api/v1",
            "http://10.0.0.5/api/v1",
        ):
            with self.assertRaises(ValueError):
                gw.validate_api_url(url)
            with self.assertRaises(speco.SpecoError):
                speco.validate_api_url(url)

    def test_simulated_client_host_docker_internal_opt_in(self):
        url = "http://host.docker.internal:3100/api/v1"
        with mock.patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(speco.SpecoError):
                speco.validate_api_url(url)
        with mock.patch.dict(
                os.environ, {"PSOP_SIMULATED_CLIENT": "1"}):
            self.assertEqual(speco.validate_api_url(url), url)
            # The opt-in never widens to any other plain-HTTP host.
            with self.assertRaises(speco.SpecoError):
                speco.validate_api_url("http://192.168.0.10:3100/api/v1")

    def test_other_schemes_and_missing_host_refused(self):
        for url in ("ftp://api.example.com", "api.example.com", ""):
            with self.assertRaises(ValueError):
                gw.validate_api_url(url)

    def test_clients_enforce_at_construction(self):
        with self.assertRaises(ValueError):
            gw.ApiClient("http://api.example.com", "id", "key", 1.0)
        with self.assertRaises(speco.SpecoError):
            speco.PsopRecorderApiClient(
                "http://api.example.com", "rec", "key", 1.0
            )


if __name__ == "__main__":
    unittest.main()
