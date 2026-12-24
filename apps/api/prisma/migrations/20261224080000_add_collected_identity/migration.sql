-- Collected identity persistence: manufacturer (+ its source, so a brand
-- inferred from the model catalog stays labelled INFERRED_FROM_MODEL and is
-- never promoted to fact), serial number and MAC address as reported by the
-- equipment/adapter/recorder. Additive and nullable; declared inventory
-- identity on "devices" is untouched. Serial is deliberately NOT unique.
-- Collected serial/MAC stay inside the organization (never logged, never
-- exposed externally).
ALTER TABLE "device_telemetry_snapshots"
  ADD COLUMN "manufacturer" TEXT,
  ADD COLUMN "manufacturer_source" TEXT,
  ADD COLUMN "serial_number" TEXT,
  ADD COLUMN "mac_address" TEXT;

ALTER TABLE "recorder_observation_snapshots"
  ADD COLUMN "manufacturer" TEXT,
  ADD COLUMN "manufacturer_source" TEXT,
  ADD COLUMN "serial_number" TEXT,
  ADD COLUMN "mac_address" TEXT;
