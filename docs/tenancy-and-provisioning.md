# Tenancy and Client Provisioning

Decision recorded 2026-12-22, approved by the product owner.

## Decision

**Client = organization. Stores = sites inside that organization.
There is no per-site ACL.**

A customer with several stores and hundreds of cameras is one
`Organization` with several `Site` rows. Every user belongs to exactly
one organization, and every query that serves a user is scoped by that
user's `organizationId`. The organization boundary is therefore the
only isolation boundary between clients, and it is the boundary the
code already enforces consistently (guard + roles per route,
org-scoped repositories).

Cross-organization access must look like "not found" (404), never
"exists but forbidden", so IDs of another client cannot be probed.

This boundary is pinned by tests:

- `apps/api/src/modules/device/services/organization-isolation.spec.ts`
  — org A cannot read, update, delete or plant devices/sites of org B,
  org A's overview is built only from org A queries, and the real
  repositories build org-scoped `where` clauses.
- `apps/api/test/security.e2e-spec.ts` ("isolates users, sites and
  sessions by organization") — the same over HTTP, including device
  read/write/delete attempts and overview contents.

If a change breaks isolation, these tests must fail. Do not weaken
them to make a feature pass; fix the feature.

## Why not per-site ACL in a shared organization

Per-site permissions inside one shared organization would only be
needed if each store were a separate client while a headquarters saw
everything. That adds a second authorization layer to every route —
exactly where cross-client leaks live — for a case no client has
asked for. If that case becomes real, it is a deliberate design
change with its own tests, not an incremental tweak.

## Model

```text
Organization (the client)
  ├── User (belongs to this organization only; ADMIN / OPERATOR / VIEWER)
  └── Site (one store / location)
       └── Device (recorder, gateway, camera, ...)
```

- **Client users** see only their own organization: all of its sites,
  nothing of any other client.
- **BiaoTech operator (pilot):** one operator user created *inside*
  the client's organization, with MFA enabled. Simple and safe for
  the first client; the operator is visible in the client's own user
  list and audit trail.
- **Platform admin (future):** a BiaoTech role that crosses
  organizations, added only when the number of clients makes
  per-client operator users painful. It must be audited on every
  cross-organization access. Do not improvise it early.

## What NOT to do

- **Never** model a client as a `Site` inside a shared organization.
  Without per-site ACL, any user of that organization would see every
  other client's stores, devices and alerts. This is the one
  modelling mistake that turns into a critical leak.
- Never share one ingestion key or gateway credential between
  clients, and never reuse a client's operator user for another
  client.
- Never connect a client before the pre-client security list is done
  (rate limits, HTTPS-only gateway, anti-replay, ingestion enabled in
  deploy) and consent is recorded.

## Provisioning the first client

Shadow mode first: collect and observe, alert nobody, promise no
guarantee until the baseline is proven.

1. **Consent and scope (LGPD).** Written authorization from the
   client: purpose, which sites/equipment, metadata-first (no images
   by default), retention, who can access, revocation and exit
   (disconnect + delete) terms. Record who authorized it.
2. **Organization.** Create the organization for the client (name,
   slug, ACTIVE). One client, one organization — even if the pilot
   is a single store.
3. **Sites.** One site per store/location, with the client's own
   naming. Devices hang under the site they physically belong to.
4. **Users and roles.** Client ADMIN for the client's responsible
   person, OPERATOR/VIEWER as needed, and the BiaoTech operator user
   inside this organization. Force password change on first login;
   enable MFA for ADMIN and for the operator before any device is
   connected.
5. **Devices.** Register recorders/gateways first, then cameras.
   Prefer identity collected from the equipment (brand, model,
   serial, channels, disks) over manual typing; manual fields are
   declared data and labelled as such. Closed-ecosystem equipment
   gets a declared verification ceiling with the reason written, so
   it stays honestly UNKNOWN instead of fake-green or alerting
   forever.
6. **Ingestion keys.** One key per device/gateway, generated in the
   system, stored only in the gateway's local secret store (never in
   chat, email or the repo). Keys are revocable per device.
7. **Gateway.** Runs on the client's network, outbound-only to the
   API over **HTTPS** (the gateway refuses plain HTTP off-loopback).
   No public port forwarding into the client's DVR/NVR, no admin
   credential of the recorder leaving the site; use a dedicated
   read-only recorder account where the equipment allows it.
8. **Shadow period.** Agree duration and success criteria up front:
   detection latency, false positives/negatives, and what counts as
   false assurance. No client-facing alerts and no operational claim
   until the criteria are met on the client's own equipment.
9. **Go-live.** Enable alerts for the client's users, confirm the
   overview shows only this client's sites, and re-run the isolation
   tests against the deployed build.
10. **Exit / revocation.** On request or contract end: revoke
    ingestion keys and operator access, disconnect the gateway,
    export what the client is entitled to, then delete the
    organization's data per the agreed retention. Deleting the
    organization must leave no orphaned devices, keys or sessions.

## Open items tied to this decision

- Ingestion must be explicitly enabled in the production deploy
  (ECS/Terraform) together with the exposure decision for the
  ingestion route; otherwise the first client gateway gets 503s.
- Rate limiting is per API process; behind multiple instances or an
  ALB, confirm `trust proxy` so per-IP limits see the real client IP,
  and consider edge limits as a complement.
- Platform-admin role: future work, see Model above.
