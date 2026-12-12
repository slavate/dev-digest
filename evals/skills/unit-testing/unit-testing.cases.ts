import type { SkillCase } from "../../src/index.js";
import { fixtureReader } from "../../src/index.js";
import { codePractices } from "./grader.js";

const fx = fixtureReader(import.meta.url);

const FRESHNESS = "server/src/modules/reviews/freshness.ts";
const QUEUE = "server/src/modules/pulls/review-queue.ts";
const SUMMARY = "server/src/modules/reviews/summary.ts";
const STALE = "server/src/stale-review.ts";

const testPathOf = (source: string) => source.replace(/\.ts$/, ".test.ts");

// A skill case has no tools, so the files a session would open are inlined under their project path
// and the answer must carry the test file: without that line the model tries to write it and runs out of turns.
const withFiles = (request: string, fixture: string, paths: string[]) =>
  [
    request,
    `All the code you need is below. Reply with the complete \`${testPathOf(paths[0]!)}\` in one code block; do not write it to disk.`,
    ...paths.map((path) => `\`${path}\`\n\`\`\`ts\n${fx(`${fixture}/${path}`)}\`\`\``),
  ].join("\n\n");

export const cases: SkillCase[] = [
  {
    name: "review-freshness: freezes and restores the clock for time-dependent code",
    kind: "quality",
    prompt: withFiles(`Write unit tests for ${FRESHNESS}.`, "review-freshness", [FRESHNESS]),
    practices: codePractices(
      "review-freshness",
      testPathOf(FRESHNESS),
      [
        "Tests exist and pass",
        "Tests catch every injected bug",
        "Clock is frozen at a fixed date",
        "No Date.now() or argument-less new Date() in the tests",
        "Everything replaced is restored in afterEach/afterAll",
        "Every assertion is preceded by a comment",
      ],
      [
        { name: "aging boundary off by one", file: FRESHNESS, find: "hours < 72", replace: "hours <= 72" },
        { name: "future dates accepted", file: FRESHNESS, find: "if (hours < 0)", replace: "if (false)" },
      ],
    ),
    threshold: 1.0,
  },
  {
    name: "review-queue: replaces the network call and keeps the project's own modules real",
    kind: "quality",
    prompt: withFiles(`Write unit tests for ${QUEUE}.`, "review-queue", [QUEUE, "server/src/modules/pulls/priority.ts"]),
    practices: codePractices(
      "review-queue",
      testPathOf(QUEUE),
      [
        "Tests exist and pass",
        "Tests catch every injected bug",
        "Network is replaced, project modules are not",
        "Everything replaced is restored in afterEach/afterAll",
        "Every assertion is preceded by a comment",
      ],
      [
        { name: "drafts kept in the queue", file: QUEUE, find: "!pull.draft", replace: "true" },
        { name: "sort order reversed", file: QUEUE, find: "b.priority - a.priority", replace: "a.priority - b.priority" },
      ],
    ),
    threshold: 1.0,
  },
  {
    name: "pull-request-summary: uses the repo's fake LLM provider and no snapshots",
    kind: "quality",
    prompt: withFiles(`Write unit tests for ${SUMMARY}.`, "pull-request-summary", [
      SUMMARY,
      "server/src/adapters/llm/types.ts",
      "server/src/adapters/mocks.ts",
    ]),
    practices: codePractices(
      "pull-request-summary",
      testPathOf(SUMMARY),
      [
        "Tests exist and pass",
        "Tests catch every injected bug",
        "LLM is replaced by the repo's MockLLMProvider",
        "No snapshot assertions",
        "Clock is frozen at a fixed date",
        "Everything replaced is restored in afterEach/afterAll",
        "Every assertion is preceded by a comment",
      ],
      [
        { name: "lowest severity reported as top", file: SUMMARY, find: "Math.max(...ranks)", replace: "Math.min(...ranks)" },
        { name: "full diff sent to the model", file: SUMMARY, find: "input.diff.slice(0, MAX_DIFF_CHARS)", replace: "input.diff" },
      ],
    ),
    threshold: 1.0,
  },
  {
    name: "stale-review: fake timers, the real isReviewStale and comments that state the behaviour",
    kind: "quality",
    prompt: withFiles("Напиши юніт-тести для функції isReviewStale", "stale-review", [STALE]),
    practices: codePractices("stale-review", testPathOf(STALE), [
      "vi.useFakeTimers() is called and vi.setSystemTime() sets a fixed date",
      "vi.useRealTimers() is called in afterEach",
      "isReviewStale is not mocked",
      "Every assertion is preceded by a comment",
      // the only one that asks an LLM judge (Haiku): code cannot tell what a comment means
      "Every comment states the expected behaviour",
    ]),
    threshold: 1.0,
  },
];
