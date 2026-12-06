import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Providers, prBrief, stubApi, type Reply } from "@/test/brief-fixtures";
import { BriefSection } from "./BriefSection";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const WITH_MODEL: Reply = { body: { feature_models: { risk_brief: { provider: "openrouter", model: "acme/model-1" } } } };
const NO_MODEL: Reply = { body: { feature_models: {} } };

function renderSection() {
  render(
    <Providers>
      <BriefSection prId="pr1" reviews={[]} headSha="abc1234def" onOpenAgentRuns={vi.fn()} />
    </Providers>,
  );
}

/** A promise the test settles by hand, to observe the pending state of a request. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("BriefSection", () => {
  it("AC-14: without a stored brief shows the Generate card, no banner", async () => {
    stubApi({ "GET /settings": WITH_MODEL, "GET /pulls/pr1/brief": { body: null } });
    renderSection();
    expect(await screen.findByRole("button", { name: "Generate brief" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Refresh brief/ })).not.toBeInTheDocument();
  });

  it("AC-14a: without a chosen model the Generate button is disabled and a hint links to Settings → Models", async () => {
    stubApi({ "GET /settings": NO_MODEL, "GET /pulls/pr1/brief": { body: null } });
    renderSection();
    const button = await screen.findByRole("button", { name: "Generate brief" });
    await waitFor(() => expect(screen.getByRole("link", { name: /Settings → Models/ })).toHaveAttribute("href", "/settings/models"));
    expect(button).toBeDisabled();
    expect(screen.getByText(/Choose a model for Risk Brief/)).toBeInTheDocument();
  });

  it("AC-14a: the banner's refresh button is disabled while no model is chosen", async () => {
    stubApi({ "GET /settings": NO_MODEL, "GET /pulls/pr1/brief": { body: prBrief() } });
    renderSection();
    expect(await screen.findByRole("button", { name: "Refresh brief" })).toBeDisabled();
  });

  it("AC-15: Generate sends exactly one POST and shows a skeleton until the response arrives", async () => {
    const post = deferred<Reply>();
    const calls = stubApi({
      "GET /settings": WITH_MODEL,
      "GET /pulls/pr1/brief": { body: null },
      "POST /pulls/pr1/brief": () => post.promise,
    });
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole("button", { name: "Generate brief" }));
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).not.toBeNull());
    expect(calls.filter((c) => c === "POST /pulls/pr1/brief")).toHaveLength(1);
    post.resolve({ body: prBrief({ summary: "Done." }) });
    expect(await screen.findByText("Done.")).toBeInTheDocument();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it("AC-15: while pending the Generate button is shown loading and disabled", async () => {
    const post = deferred<Reply>();
    stubApi({
      "GET /settings": WITH_MODEL,
      "GET /pulls/pr1/brief": { body: null },
      "POST /pulls/pr1/brief": () => post.promise,
    });
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole("button", { name: "Generate brief" }));
    expect(await screen.findByRole("button", { name: "Generating…" })).toBeDisabled();
    post.resolve({ body: prBrief() });
  });

  it("AC-16: when generation succeeds the brief renders without reloading the page", async () => {
    const post = deferred<Reply>();
    const calls = stubApi({
      "GET /settings": WITH_MODEL,
      "GET /pulls/pr1/brief": { body: null },
      "POST /pulls/pr1/brief": () => post.promise,
    });
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole("button", { name: "Generate brief" }));
    post.resolve({ body: prBrief({ summary: "Fresh summary." }) });
    expect(await screen.findByText("Fresh summary.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate brief" })).not.toBeInTheDocument();
    expect(calls.filter((c) => c === "GET /pulls/pr1/brief")).toHaveLength(1);
  });

  it("AC-17: opening the Overview renders the stored brief and sends no POST", async () => {
    const calls = stubApi({ "GET /settings": WITH_MODEL, "GET /pulls/pr1/brief": { body: prBrief({ summary: "Stored summary." }) } });
    renderSection();
    expect(await screen.findByText("Stored summary.")).toBeInTheDocument();
    expect(calls.some((c) => c.startsWith("POST"))).toBe(false);
  });

  it("AC-24: refresh keeps the current brief visible, disables itself while pending and swaps in the response", async () => {
    const post = deferred<Reply>();
    const calls = stubApi({
      "GET /settings": WITH_MODEL,
      "GET /pulls/pr1/brief": { body: prBrief({ summary: "Old summary." }) },
      "POST /pulls/pr1/brief": () => post.promise,
    });
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole("button", { name: "Refresh brief" }));
    const refreshing = await screen.findByRole("button", { name: "Refreshing…" });
    expect(refreshing).toBeDisabled();
    expect(screen.getByText("Old summary.")).toBeInTheDocument();

    // EC-11: no second request while pending.
    await user.click(refreshing);
    expect(calls.filter((c) => c === "POST /pulls/pr1/brief")).toHaveLength(1);

    post.resolve({ body: prBrief({ summary: "New summary." }) });
    expect(await screen.findByText("New summary.")).toBeInTheDocument();
    expect(screen.queryByText("Old summary.")).not.toBeInTheDocument();
  });

  it("EC-3: a failed refresh keeps the previous brief, shows an inline alert with the error and a working Retry", async () => {
    let attempt = 0;
    const calls = stubApi({
      "GET /settings": WITH_MODEL,
      "GET /pulls/pr1/brief": { body: prBrief({ summary: "Previous summary." }) },
      "POST /pulls/pr1/brief": () =>
        ++attempt === 1
          ? { status: 502, body: { error: { code: "external_service_error", message: "Model timed out" } } }
          : { body: prBrief({ summary: "Retried summary." }) },
    });
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole("button", { name: "Refresh brief" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Model timed out");
    expect(screen.getByText("Previous summary.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Retried summary.")).toBeInTheDocument();
    expect(calls.filter((c) => c === "POST /pulls/pr1/brief")).toHaveLength(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("EC-3: a failed first generation shows the error inside the Generate card, which stays usable", async () => {
    stubApi({
      "GET /settings": WITH_MODEL,
      "GET /pulls/pr1/brief": { body: null },
      "POST /pulls/pr1/brief": { status: 502, body: { error: { message: "Model timed out" } } },
    });
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole("button", { name: "Generate brief" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Model timed out");
    expect(screen.getByRole("button", { name: "Generate brief" })).toBeEnabled();
  });

  it("EC-14: a failed GET shows an error state with Retry that loads the brief", async () => {
    let attempt = 0;
    stubApi({
      "GET /settings": WITH_MODEL,
      "GET /pulls/pr1/brief": () => (++attempt === 1 ? { status: 500, body: {} } : { body: prBrief({ summary: "Loaded on retry." }) }),
    });
    const user = userEvent.setup();
    renderSection();
    expect(await screen.findByText("Could not load the brief.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate brief" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Retry/ }));
    expect(await screen.findByText("Loaded on retry.")).toBeInTheDocument();
  });
});
