# Intelbras inventory preview in the local lab

Open Asset Management as an administrator at http://127.0.0.1:5173.
Use **Add Intelbras recorder & discover**. Choose the site, then enter only
connection basics: recorder address on the local network, HTTP port,
read-only recorder account and password. Manufacturer, model, firmware,
serial, channels and disks are discovered from the equipment — there is no
serial field, by design. Leave at least 30 seconds between previews; a
failed login starts a local cooldown and is never retried automatically.

Configure the single allowed target in `apps/gateway/.env.intelbras.local`
(kept out of Git):

```
PSOP_INTELBRAS_HOST=192.168.0.20
PSOP_INTELBRAS_PORT=80
PSOP_DISCOVERY_SITE_ID=<site UUID>
```

The address typed in the form must match the configured private IPv4
address exactly; arbitrary hosts are refused before any request is sent
(anti-SSRF). `PSOP_DISCOVERY_SITE_ID` may also live in `.env.speco.local`.

The gateway makes read-only CGI GETs with digest auth, no proxy, no
redirect, short timeouts and response caps. Core identity and channel
queries must answer or the preview is refused as incomplete; a storage
query that does not answer shows disk status as unknown, never as "no
disk". Credentials and serials are never logged. Production is disabled;
the route requires the local lab dashboard and an ADMIN session.

For a new recorder, review the discovered identity in the pre-filled form
(collected fields are read-only) and select Register device. This creates
the recorder only; channels and disks stay preview/inventory until
continuous collection exists for this adapter. An already-registered
serial creates no duplicate.

Bench validation still required: CGI endpoint and field names vary by
Intelbras line and firmware, so confirm them on a lab/borrowed DVR before
any client use. No Intelbras Cloud/P2P access is used or implied.
