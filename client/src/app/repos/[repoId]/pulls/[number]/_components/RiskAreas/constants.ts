import { SEV } from "@devdigest/ui";
import type { RiskSeverity } from "@devdigest/shared";

/** Severity colour of a risk icon; same tokens as finding severities. */
export const RISK_SEVERITY_COLOR: Record<RiskSeverity, string> = {
  high: SEV.CRITICAL.c,
  medium: SEV.WARNING.c,
  low: SEV.SUGGESTION.c,
};
