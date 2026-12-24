"""Static checks: simulated remote client + Terraform ingestion (A4)."""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SIM = ROOT / "apps/gateway/simulated-client"


class SimulatedClientTest(unittest.TestCase):
    def test_compose_publishes_no_ports_and_calls_out(self):
        compose = (SIM / "docker-compose.yml").read_text()
        self.assertNotIn("ports:", compose)
        self.assertIn("host.docker.internal:host-gateway", compose)
        self.assertIn(".env.simulated-client.local", compose)
        self.assertIn('PSOP_SIMULATED_CLIENT: "1"', compose)

    def test_env_example_has_no_real_secret(self):
        example = (SIM / ".env.example").read_text()
        self.assertIn("mock-reader", example)
        self.assertIn("<ingestion key", example)

    def test_terraform_enables_ingestion_a4(self):
        ecs = (ROOT / "infra/terraform/deployment/ecs.tf").read_text()
        variables = (
            ROOT / "infra/terraform/deployment/variables.tf").read_text()
        self.assertIn("LOCAL_TELEMETRY_INGESTION_ENABLED", ecs)
        self.assertIn("var.local_telemetry_ingestion_enabled", ecs)
        self.assertIn('"TELEMETRY_DEMO_MODE"', ecs)
        self.assertIn('variable "local_telemetry_ingestion_enabled"',
                      variables)


if __name__ == "__main__":
    unittest.main()
