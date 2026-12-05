/* Smart Diff domain rules for the Files changed tab: role order, labels, grouping.
   Pure functions, no React. Runtime values from @devdigest/shared can't be imported
   (next build), so the role list is local and tied to the contract with `satisfies`. */
import type { PrFile, SmartDiffResponse, SmartDiffRole } from "@devdigest/shared";

export const ROLE_ORDER = ["core", "tests", "wiring", "docs", "boilerplate"] as const satisfies readonly SmartDiffRole[];

/** prReview.smartDiff message key of the group title. */
export const ROLE_LABEL_KEY = {
  core: "coreLabel",
  tests: "testsLabel",
  wiring: "wiringLabel",
  docs: "docsLabel",
  boilerplate: "boilerplateLabel",
} as const satisfies Record<SmartDiffRole, string>;

/** prReview.smartDiff message key of the muted subtitle. */
export const ROLE_SUBTITLE_KEY = {
  core: "coreSubtitle",
  tests: "testsSubtitle",
  wiring: "wiringSubtitle",
  docs: "docsSubtitle",
  boilerplate: "boilerplateSubtitle",
} as const satisfies Record<SmartDiffRole, string>;

/** The small coloured square in the group header. */
export const ROLE_COLOR = {
  core: "var(--accent)",
  tests: "var(--ok)",
  wiring: "var(--info)",
  docs: "var(--text-muted)",
  boilerplate: "var(--text-muted)",
} as const satisfies Record<SmartDiffRole, string>;

export const COLLAPSED_BY_DEFAULT = {
  core: false,
  tests: false,
  wiring: false,
  docs: true,
  boilerplate: true,
} as const satisfies Record<SmartDiffRole, boolean>;

export interface FileGroup {
  role: SmartDiffRole;
  files: PrFile[];
}

/**
 * Split `files` into role groups. Only path → role is taken from the server response; file order
 * inside a group stays the GitHub order of `files`. Unknown paths (and no data) → core. Empty groups dropped.
 */
export function groupFiles(files: PrFile[], data?: SmartDiffResponse): FileGroup[] {
  const roleOf = new Map<string, SmartDiffRole>();
  for (const g of data?.groups ?? []) for (const f of g.files) roleOf.set(f.path, g.role);
  const byRole = new Map<SmartDiffRole, PrFile[]>();
  for (const f of files) {
    const role = roleOf.get(f.path) ?? "core";
    byRole.set(role, [...(byRole.get(role) ?? []), f]);
  }
  return ROLE_ORDER.flatMap((role) => {
    const list = byRole.get(role);
    return list ? [{ role, files: list }] : [];
  });
}
