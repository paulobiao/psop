# Intelbras local agent: design and mock test

Client access today is app/Intelbras Cloud only. That gives the operator
a picture; it gives PSOP no programmatic access (no public developer
API), and this design does not use or imply Cloud/P2P access. The way in
is a small agent on the client's own network talking CGI to the DVR
locally and calling the PSOP API outbound over HTTPS.

## Agent design (client network)

- **Placement:** any always-on host on the DVR's LAN (mini-PC, NAS,
  existing server). It runs `apps/gateway/intelbras_collector.py
  --watch`; nothing listens inbound.
- **Outbound only:** DVR CGI is read-only GETs on the LAN; PSOP API is
  HTTPS outbound (`validate_api_url` refuses plain HTTP off-loopback).
  No port forwarding, no public DVR exposure; if the client router has
  DVR ports open today, closing them is part of go-live, not a shortcut.
- **Credentials:** a dedicated read-only DVR account created for PSOP
  (never the client's admin/app password), plus a per-device PSOP
  ingestion key. Both live only in `apps/gateway/.env.intelbras.local`
  on the agent host (out of Git, never in argv, chat or logs). Serial
  and MAC persist only inside the client organization; the collector
  summary prints counts and codes only.
- **Tenancy:** client = organization, stores = sites. The recorder and
  its mapped channels are devices in that organization; identity is
  collected, divergence is flagged, nothing is typed by hand.
- **Honesty rules carried over:** login failure starts a cooldown and
  is never retried aggressively (DVR lockout protection); storage that
  does not answer is UNKNOWN, never "no disk"; channel titles/config
  are not live proof, so observations say `unknown` until a source
  proves online/offline; unmapped channels stay recorder inventory.
- **Consent / LGPD gates before connecting:** written authorization
  from whoever owns the installation, purpose and retention agreed,
  metadata first (no images), named responsible on both sides.
- **Shadow mode first:** collect and compare against the app/operator
  view for an agreed period; no client alerts and no operational claim
  until detection latency, false positives and false assurance are
  measured against ground truth.
- **Exit / revocation:** delete the dedicated DVR account, revoke the
  ingestion key, stop the agent, and delete or export the organization's
  data per the agreement. Nothing on the client network keeps calling
  out after that.

## Test today on the Mac, no real DVR (mock)

The mock is a synthetic loopback DVR (`MOCK123456789`, 4 channels, 1
disk). It binds loopback only and refuses anything else.

Terminal 1, from the repo root:

```sh
python3 apps/gateway/mock_intelbras_dvr.py --port 18080
```

It prints the synthetic login (`mock-reader` / `mock-password`).

Terminal 2: point discovery at the mock. Get the lab site UUID:

```sh
docker exec psop-postgres psql -U psop -d psop -c "SELECT id, name FROM sites;"
```

Write `apps/gateway/.env.intelbras.local` (out of Git), substituting the
site UUID:

```sh
PSOP_INTELBRAS_HOST=127.0.0.1
PSOP_INTELBRAS_PORT=18080
PSOP_DISCOVERY_SITE_ID=<site UUID from the query above>
```

Start the lab (`pnpm lab:start`), open http://127.0.0.1:5173 as ADMIN,
Asset Management -> **Add Intelbras recorder & discover**, choose the
site and enter only connection basics: address `127.0.0.1`, port
`18080`, user `mock-reader`, password `mock-password`. The system
discovers manufacturer/model/firmware/serial, 4 channels and the disk;
registering creates the recorder with collected fields read-only.
Registering again creates no duplicate.

Variants: restart the mock with `--no-storage` to see disk UNKNOWN
(never "no disk"); a wrong password shows a generic login error and
starts the cooldown instead of retrying.

Continuous collection against the mock (optional): add to the same env
file `PSOP_INTELBRAS_USERNAME=mock-reader`,
`PSOP_INTELBRAS_PASSWORD=mock-password`,
`PSOP_API_URL=http://127.0.0.1:3100` (loopback lab only) and the
recorder device id/key issued for the registered mock device, then:

```sh
python3 apps/gateway/intelbras_collector.py --once
```

Expected summary: `status online`, 4 channels, storage REPORTED, counts
only — no serial or credential printed.

## Still required before any client

Bench validation on a real/borrowed Intelbras DVR (CGI endpoint and
field names vary by line/firmware), the consent/LGPD gates above, a
dedicated read-only account, shadow mode with agreed criteria, and
closing any public DVR port forwarding. The mock proves the PSOP side
end to end; it proves nothing about a specific client's firmware.
