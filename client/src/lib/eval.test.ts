// Covers:
// - AC-63: the result line of a case (must_find, no must_find, extra false positives, never run, error text)
// - AC-59: expectation chip text, incl. `must_not_flag` without severity (words, not colour)
// - NFR-4 / AC-91: run cost text (full, lower bound with case count, unknown) and the unknown-cost reasons
// - AC-65: the Eval Dashboard nav item after Conventions, active on every /eval route
// There is no client-side line diff: the prompt diff of the Compare modal comes from the server (see CompareModal.test.tsx).
import { describe, it, expect } from "vitest";
import { createTranslator } from "next-intl";
import type { EvalExpectationChip } from "@devdigest/shared";
import { NAV } from "@devdigest/ui";
import evalMessages from "../../messages/en/eval.json";
import { activeKeyFor } from "@/components/app-shell/helpers";
import {
  costUnknownReasonText,
  expectationChipText,
  formatUsd,
  resultLine,
  runCostText,
  type Translate,
} from "./eval";

const t = createTranslator({ locale: "en", messages: { eval: evalMessages }, namespace: "eval" }) as unknown as Translate;

const score = (expected: number, matched: number, got: number, extra: number) => ({ expected, matched, got, extra });

describe("resultLine (AC-63)", () => {
  it("AC-63: reads `expected <e>, matched <m>` when the case has must_find expectations", () => {
    // matched findings are counted against the expected ones
    expect(resultLine(t, { status: "fail", score: score(3, 2, 2, 0), error: null })).toBe("expected 3, matched 2");
  });

  it("AC-63: reads `expected 0 findings, got <g>` when the case has no must_find expectation", () => {
    // `got` is shown as is
    expect(resultLine(t, { status: "fail", score: score(0, 0, 2, 0), error: null })).toBe("expected 0 findings, got 2");
  });

  it("AC-63: adds ` · <x> extra` for every other false positive, on both forms", () => {
    // a must_find case with two more false positives
    expect(resultLine(t, { status: "pass", score: score(2, 2, 2, 2), error: null })).toBe("expected 2, matched 2 · 2 extra");
    // a case without must_find keeps the same suffix
    expect(resultLine(t, { status: "fail", score: score(0, 0, 1, 3), error: null })).toBe("expected 0 findings, got 1 · 3 extra");
  });

  it("AC-63: says `never run` when the case has no result at all", () => {
    // null and undefined both mean no result
    expect(resultLine(t, null)).toBe("never run");
    // an undefined result reads the same
    expect(resultLine(t, undefined)).toBe("never run");
  });

  it("AC-63: shows the error text for an error and a fallback when the text is empty", () => {
    // the stored error text is the line
    expect(resultLine(t, { status: "error", score: null, error: "Model call timed out" })).toBe("Model call timed out");
    // an empty error does not leave an empty line
    expect(resultLine(t, { status: "error", score: null, error: "  " })).toBe("the case ended in an error");
  });
});

describe("expectationChipText (AC-59)", () => {
  const chip = (over: Partial<EvalExpectationChip>): EvalExpectationChip => ({
    empty: false,
    type: "must_find",
    severity: "CRITICAL",
    category: "security",
    more: 0,
    ...over,
  });

  it("AC-59: shows `<severity> · <category>` of the first expectation and `+<n>` for more", () => {
    // a single expectation
    expect(expectationChipText(t, chip({}))).toBe("CRITICAL · security");
    // two more expectations
    expect(expectationChipText(t, chip({ more: 2 }))).toBe("CRITICAL · security +2");
  });

  it("AC-59: shows `empty []` for an empty expectation list", () => {
    // no expectation at all
    expect(expectationChipText(t, chip({ empty: true, type: null, severity: null, category: null }))).toBe("empty []");
  });

  it("AC-59: marks a must_not_flag expectation in words, also without a severity", () => {
    // with severity and category the words come first
    expect(expectationChipText(t, chip({ type: "must_not_flag" }))).toBe("must not flag · CRITICAL · security");
    // without a severity only the category follows
    expect(expectationChipText(t, chip({ type: "must_not_flag", severity: null }))).toBe("must not flag · security");
    // without any label the words stand alone
    expect(expectationChipText(t, chip({ type: "must_not_flag", severity: null, category: null }))).toBe("must not flag");
  });
});

describe("cost text (NFR-4, AC-91)", () => {
  it("NFR-4: a complete run shows its total", () => {
    // two decimals, dollar sign
    expect(runCostText(t, { total: 0.23, known_sum: 0.23, known_cases: 8, executed_cases: 8 })).toBe("$0.23");
  });

  it("NFR-4: a partly known run shows the known sum as a lower bound with the case count", () => {
    // `≥ $0.18 · 7/8 cases`
    expect(runCostText(t, { total: null, known_sum: 0.18, known_cases: 7, executed_cases: 8 })).toBe("≥ $0.18 · 7/8 cases");
  });

  it("NFR-4: a run with no known cost shows a dash, and a cost under one cent keeps three decimals", () => {
    // unknown is not $0.00
    expect(runCostText(t, { total: null, known_sum: null, known_cases: 0, executed_cases: 3 })).toBe("—");
    // a cheap run does not read $0.00
    expect(formatUsd(0.004)).toBe("$0.004");
  });

  it("AC-91: names the reason a result has no cost, with the model for a missing price", () => {
    // no known price
    expect(costUnknownReasonText(t, { cost_usd: null, cost_unknown_reason: "no_price", model: "acme/model-1" })).toBe(
      "no known price for acme/model-1",
    );
    // failed call
    expect(costUnknownReasonText(t, { cost_usd: null, cost_unknown_reason: "call_failed", model: "acme/model-1" })).toBe(
      "the model call failed before usage was reported",
    );
    // a known cost has no reason
    expect(costUnknownReasonText(t, { cost_usd: 0.02, cost_unknown_reason: null, model: "acme/model-1" })).toBeNull();
  });
});

describe("Eval Dashboard nav item (AC-65)", () => {
  it("AC-65: sits in SKILLS LAB right after Conventions, with the gauge icon, pointing to /eval", () => {
    const items = NAV.find((g) => g.section === "SKILLS LAB")!.items;
    const at = items.findIndex((i) => i.key === "conventions");
    // the next item is the Eval Dashboard
    expect(items[at + 1]).toMatchObject({ key: "eval", label: "Eval Dashboard", icon: "Gauge", href: "/eval" });
  });

  it("AC-65: is the active item on every /eval route", () => {
    // the overview
    expect(activeKeyFor("/eval")).toBe("eval");
    // an agent dashboard
    expect(activeKeyFor("/eval/a1")).toBe("eval");
    // other routes do not light it
    expect(activeKeyFor("/agents/a1")).not.toBe("eval");
  });
});
