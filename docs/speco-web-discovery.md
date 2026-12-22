# Speco inventory preview in the local lab

Open Asset Management as an administrator at http://127.0.0.1:5173.
Use Add recorder & discover. Choose the site, then enter the expected recorder
serial, HTTP port, read-only recorder account and password. Use the recorder
credentials only. The gateway makes one login attempt per request. Leave at
least 30 seconds between previews. If login fails, check credentials and the
device cooldown before repeating. An additional login may affect hardware
with a session limit. Check the continuous watcher after testing.

The API runs python3 from its PATH, with OpenSSL available, from apps/api or
the repository root. It reads apps/gateway/.env.speco.local and the existing
speco.local.json mapping. The configured recorder ID must belong to the
selected site and organization. For a fresh lab without a mapping or
PSOP_SPECO_RECORDER_DEVICE_ID, set PSOP_DISCOVERY_SITE_ID to the site UUID
in .env.speco.local alongside PSOP_SPECO_HOST and PSOP_SPECO_PORT.
Only one configured target is supported. Keep local files out of Git.

Use a trusted isolated lab network. The adapter uses HTTP to the configured
private IPv4 address. The browser sends credentials to the local API, which
passes them over stdin. Disable request-body logging. Production is disabled.
No arbitrary host selection, automatic retries, remote P2P or camera logins.

Existing recorders show a preview only. For new recorders, review the
pre-filled form and select Register device. This creates the recorder only.
Continuous monitoring still requires the normal gateway mapping and ingestion
key. The preview never rewrites the mapping or creates camera records.
An unknown disk state means the query is inconclusive. Check playback
separately before concluding that video is being recorded.
