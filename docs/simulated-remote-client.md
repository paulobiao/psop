# Simulated remote client

Proves the remote-client shape before any real client exists: one
container is the client's site. Inside it a synthetic Intelbras DVR
listens on loopback only and the collector agent is the only thing
that talks out, to the lab API on the host. No ports are published,
so the DVR is unreachable from outside — like a real site behind NAT,
with no port forwarding and no cloud/app access involved.

Discovery does not apply remotely: nobody runs the dashboard preview
inside the client's network. The operator registers the recorder in
PSOP (organization = client, site = store), generates the ingestion
key once in the device detail, and hands device id + key to the agent
config. Identity, channels and disks then arrive collected by the
agent; nothing about the equipment is typed by hand.

## Run it (lab Mac)

1. Lab up (`pnpm lab:start`), mock recorder registered in PSOP and
   its ingestion key generated in the device detail.
2. Copy the example env and fill it locally (out of Git):

   ```sh
   cp apps/gateway/simulated-client/.env.example \
      apps/gateway/simulated-client/.env.simulated-client.local
   # edit: PSOP_RECORDER_DEVICE_ID / PSOP_RECORDER_DEVICE_KEY
   ```

3. Start the simulated site:

   ```sh
   docker compose -f apps/gateway/simulated-client/docker-compose.yml up --build
   ```

   Expected: collector cycles `status online`, 4 channels, storage
   REPORTED; the recorder in PSOP leaves Never seen and heartbeats.
   The plain-HTTP hop to `host.docker.internal` exists only under
   the explicit `PSOP_SIMULATED_CLIENT=1` opt-in for this synthetic
   lab; a real agent always uses HTTPS to the production API, where
   Terraform now sets `LOCAL_TELEMETRY_INGESTION_ENABLED` (audit A4).

## Failure, reconnection, revocation drills

- **DVR/network failure:** `docker compose ... exec simulated-client
  pkill -f mock_intelbras_dvr` — cycles report unreachable, never
  online; PSOP ages the heartbeat honestly.
- **Reconnection:** restart the service; collection resumes without
  touching PSOP.
- **Revocation:** rotate the ingestion key in the PSOP device detail;
  the next agent cycle must fail `PSOP_API_HTTP_401` and deliver
  nothing. Updating the env file with the new key restores service.
  This is the same exit path a real client gets: rotate/revoke the
  key, delete the dedicated read-only DVR account, stop the agent.

## Limits

Synthetic only: this proves agent placement, outbound delivery,
failure honesty and revocation. It proves nothing about a real
Intelbras firmware (bench validation still required), and it is not
a substitute for consent/LGPD gates and shadow mode with a client.
