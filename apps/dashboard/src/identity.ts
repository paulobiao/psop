import type { IntelligenceField } from "./types";

/** Provenance label for an identity field. Inferred is never a fact. */
export function identitySourceLabel(
  field: IntelligenceField | null | undefined,
  manufacturerSource?: string | null,
): string {
  if (!field?.value) return "not reported";
  if (
    field.confidence === "INFERRED" ||
    manufacturerSource === "INFERRED_FROM_MODEL"
  ) {
    return "inferred from model — not verified";
  }
  if (field.confidence === "DECLARED") return "declared by operator";
  if (field.confidence === "OBSERVED" || field.confidence === "VERIFIED") {
    return "collected from equipment";
  }
  return "source unknown";
}

export function identityFieldText(
  field: IntelligenceField | null | undefined,
  manufacturerSource?: string | null,
): string {
  if (!field?.value) return "Not reported";
  return `${field.value} · ${identitySourceLabel(field, manufacturerSource)}`;
}

/** Mask all but the last 4 characters, for list/divergence surfaces. */
export function maskIdentifier(value: string | null | undefined): string {
  if (!value) return "—";
  const trimmed = value.trim();
  if (trimmed.length <= 4) return "••••";
  return `••••${trimmed.slice(-4)}`;
}

export function ceilingLabel(
  ceiling: string | null | undefined,
  reason: string | null | undefined,
): string | null {
  if (!ceiling || ceiling === "NONE") return null;
  return `Verification ceiling · ${reason?.trim() || "closed ecosystem, no open protocol"}`;
}
