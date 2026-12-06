import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { RunTrace } from "@devdigest/shared";
import messages from "@/../messages/en/runs.json";
import { TraceBody } from "./TraceBody";

afterEach(cleanup);

const SPECS_TEXT = '### docs/a.md\n<untrusted source="docs/a.md">\nalpha needle\n</untrusted>';
const SPECS_LABEL = "Project context — attached specs (untrusted)";

const trace = (over: Partial<RunTrace> = {}): RunTrace => ({
  config: { agent: "Security", version: "1", provider: "openai", model: "gpt-4.1", pr: 482, source: "local" },
  stats: { duration_ms: 8200, tokens_in: 12000, tokens_out: 1500, cost_usd: 0.06, findings: 0, grounding: "0/0 passed" },
  prompt_assembly: { system: "sys", skills: null, memory: null, repo_map: "map", specs: SPECS_TEXT, callers: "callers", user: "diff" },
  tool_calls: [],
  raw_output: "",
  memory_pulled: [],
  specs_read: ["docs/a.md"],
  project_context: { sha: "abc123", tokens: 420, calls: 1, docs: [{ path: "docs/a.md", tokens: 400, status: "injected" }] },
  log: [],
  ...over,
});

async function renderBody(t: RunTrace) {
  render(
    <NextIntlClientProvider locale="en" messages={{ runs: messages }}>
      <TraceBody trace={t} findings={[]} />
    </NextIntlClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByText("Prompt assembly")); // collapsed by default
  return user;
}

describe("TraceBody project context", () => {
  it("AC-34: the block is labelled with its token count and sits after the repo skeleton and before callers", async () => {
    await renderBody(trace());
    const specs = screen.getByText(`${SPECS_LABEL} ≈ 420 tokens`);
    const repoMap = screen.getByText("Repo skeleton — repo-intel (dynamic)");
    const callers = screen.getByText("Callers of changed symbols — repo-intel (dynamic)");
    expect(repoMap.compareDocumentPosition(specs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(specs.compareDocumentPosition(callers) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("AC-34: an old trace without project_context keeps the plain label", async () => {
    await renderBody(trace({ project_context: undefined }));
    expect(screen.getByText(SPECS_LABEL)).toBeInTheDocument();
  });

  it("AC-33: a map-reduce run labels the cost as tokens × calls", async () => {
    await renderBody(trace({ project_context: { sha: "abc", tokens: 420, calls: 3, docs: [] } }));
    expect(screen.getByText(`${SPECS_LABEL} ≈ 420 tokens × 3 calls`)).toBeInTheDocument();
  });

  it("AC-35: fullscreen titles the modal without the token suffix and searches inside the block", async () => {
    const user = await renderBody(trace());
    const row = screen.getByText(`${SPECS_LABEL} ≈ 420 tokens`).closest("div")!.parentElement!;
    await user.click(within(row).getByRole("button", { name: "Open fullscreen" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(SPECS_LABEL, { exact: true })).toBeInTheDocument();
    const search = within(dialog).getByPlaceholderText("Search in this block…");
    await user.type(search, "needle");
    expect(within(dialog).getByText("1 / 4")).toBeInTheDocument();
  });

  it("AC-35: Copy in the fullscreen modal copies the full block text", async () => {
    const user = await renderBody(trace());
    const row = screen.getByText(`${SPECS_LABEL} ≈ 420 tokens`).closest("div")!.parentElement!;
    await user.click(within(row).getByRole("button", { name: "Open fullscreen" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Copy" }));
    expect(await navigator.clipboard.readText()).toBe(SPECS_TEXT);
  });

  it("AC-36: Specs read lists attached docs in order, then missing ones marked missing", async () => {
    await renderBody(
      trace({
        specs_read: ["docs/b.md", "docs/a.md"],
        project_context: {
          sha: "abc",
          tokens: 10,
          calls: 1,
          docs: [
            { path: "docs/b.md", tokens: 5, status: "injected" },
            { path: "docs/a.md", tokens: 5, status: "truncated" },
            { path: "docs/gone.md", tokens: 0, status: "missing" },
          ],
        },
      }),
    );
    const row = screen.getByText("Specs read").parentElement!;
    const text = row.textContent!;
    expect(text.indexOf("docs/b.md")).toBeLessThan(text.indexOf("docs/a.md"));
    expect(text.indexOf("docs/a.md")).toBeLessThan(text.indexOf("docs/gone.md"));
    expect(within(row).getByText("(missing)")).toBeInTheDocument();
    expect(within(row).getAllByText(/missing/)).toHaveLength(1);
  });

  it("AC-36: Specs read says none when nothing was attached", async () => {
    await renderBody(trace({ specs_read: [], project_context: undefined, prompt_assembly: { system: "s", skills: null, memory: null, specs: null, user: "u" } }));
    expect(within(screen.getByText("Specs read").parentElement!).getByText("none")).toBeInTheDocument();
  });

  it("AC-36: a run where every attached doc was missing still lists them instead of 'none'", async () => {
    await renderBody(
      trace({
        specs_read: [],
        project_context: { sha: "abc", tokens: 0, calls: 1, docs: [{ path: "docs/gone.md", tokens: 0, status: "missing" }] },
        prompt_assembly: { system: "s", skills: null, memory: null, specs: null, user: "u" },
      }),
    );
    const row = screen.getByText("Specs read").parentElement!;
    expect(within(row).getByText("docs/gone.md")).toBeInTheDocument();
    expect(within(row).queryByText("none")).not.toBeInTheDocument();
  });
});
