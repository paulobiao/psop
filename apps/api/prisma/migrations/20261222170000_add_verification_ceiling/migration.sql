-- Declared ceiling on individual verification (closed-ecosystem equipment
-- behind a closed station, with no open protocol path for evidence).
CREATE TYPE "DeviceVerificationCeiling" AS ENUM ('NONE', 'CLOSED_ECOSYSTEM');

ALTER TABLE "devices"
  ADD COLUMN "verification_ceiling" "DeviceVerificationCeiling" NOT NULL DEFAULT 'NONE',
  ADD COLUMN "ceiling_reason" TEXT;
