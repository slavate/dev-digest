import type { IconName } from "@devdigest/ui";
import type { IntentConfidence, IntentRiskKind } from "@devdigest/shared";

/** Icon per risk kind; unknown kinds fall back to Info. */
export const RISK_ICONS = {
  auth: "Lock",
  dependency: "Boxes",
  performance: "Gauge",
  data: "Database",
  api: "Globe",
  config: "Settings",
  other: "Info",
} satisfies Record<IntentRiskKind, IconName>;

export const FALLBACK_RISK_ICON: IconName = "Info";

/** Badge colour per confidence tier (`none` renders no badge). */
export const CONFIDENCE_COLORS = {
  high: "var(--ok)",
  medium: "var(--warn)",
  low: "var(--text-muted)",
} satisfies Record<Exclude<IntentConfidence, "none">, string>;
