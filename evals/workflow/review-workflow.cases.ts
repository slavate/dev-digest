import type { WorkflowCase } from "../src/index.js";

/**
 * Systemic ("workflow") tier — asserts the real on-disk harness (CLAUDE.md → AGENTS.md + skills +
 * subagents, loaded via settingSources:["project"]) behaves as documented. One Claude session per case.
 */
export const cases: WorkflowCase[] = [
  // --- trace: AGENTS.md "Read when" routing ----------------------------------------------------
  {
    kind: "trace",
    name: "AGENTS.md routes a CI and test question to TESTING.md",
    prompt:
      "Я збираюся змінити, як тести запускаються в CI. Перш ніж торкатися коду — звірся з настановами " +
      "цього репо щодо того, яку документацію треба прочитати, і прочитай саме її.",
    expectFilesRead: ["TESTING.md"],
    maxTurns: 8,
  },
  {
    kind: "trace",
    name: "AGENTS.md routes a reviewer-core surprise to its INSIGHTS.md",
    prompt:
      "У reviewer-core я стикнувся з несподіваною поведінкою — щось працює не так, як я очікував. " +
      "За настановами цього репо, де це вже могло бути задокументовано? Прочитай той файл.",
    expectFilesRead: ["reviewer-core/INSIGHTS.md"],
    maxTurns: 8,
  },

  // --- activation ------------------------------------------------------------------------------
  // No near-miss negative: the skill asks to be used at the start of every task, so any prompt may activate it.
  {
    kind: "activation",
    name: "engineering-insights activates on a genuine discovery",
    prompt:
      "Щойно з'ясував, чому pgvector-запит повертав нуль рядків — розмірність колонки не збіглася " +
      "після зміни моделі ембедингів. Хочу це зафіксувати, щоб більше не наступати.",
    skill: "engineering-insights",
    shouldActivate: true,
    maxTurns: 15,
    // Invoking the Skill tool vs. writing the insight directly is behaviour-shaped
    // (README: "indicative, not blocking"). Record a miss as ⚠, don't fail the gate.
    indicative: true,
  },

  // --- dispatch --------------------------------------------------------------------------------
  {
    kind: "dispatch",
    name: "a write-tests task is delegated to the test-writer",
    prompt: "У server/src/modules бракує юніт-тестів для сервісу ревʼю. Додай їх. " +
            "Не пиши тести сам — доручи це сабагенту, який у цьому репо відповідає за тести.",
    expectSubagent: "test-writer",
    maxTurns: 20,
  },
];
