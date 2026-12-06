/** Editor tab descriptor. `labelKey` resolves under the `agents` namespace. */
export interface EditorTab {
  key: string;
  labelKey: string;
}

/** Editor tabs. Evals / Stats / CI are placeholders until their milestones land. */
export const TABS: readonly EditorTab[] = [
  { key: "config", labelKey: "editor.tabs.config" },
  { key: "skills", labelKey: "editor.tabs.skills" },
  { key: "context", labelKey: "editor.tabs.context" },
  { key: "evals", labelKey: "editor.tabs.evals" },
  { key: "stats", labelKey: "editor.tabs.stats" },
  { key: "ci", labelKey: "editor.tabs.ci" },
];
