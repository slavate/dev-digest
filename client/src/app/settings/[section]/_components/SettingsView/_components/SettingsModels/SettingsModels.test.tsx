import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import { Providers, stubApi, type Reply } from "@/test/brief-fixtures";
import { SettingsModels } from "./SettingsModels";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NO_MODEL: Reply = { body: { feature_models: {} } };
const WITH_MODEL: Reply = { body: { feature_models: { risk_brief: { provider: "openrouter", model: "acme/model-1" } } } };

/** The picker row of one feature: the container that holds its label, tag and select. */
async function rowOf(label: string) {
  const text = await screen.findByText(label, { selector: "label" });
  return text.closest("div")!.parentElement!;
}

function renderModels(settings: Reply) {
  stubApi({ "GET /settings": settings, "GET /providers/openrouter/models": { body: [] } });
  render(
    <Providers>
      <SettingsModels />
    </Providers>,
  );
}

describe("SettingsModels", () => {
  it("AC-36: with no model chosen, Risk Brief shows a Not selected tag instead of the default tag and an empty picker", async () => {
    renderModels(NO_MODEL);
    const row = await rowOf("Risk Brief");
    expect(await within(row).findByText("Not selected")).toBeInTheDocument();
    expect(within(row).queryByText("default")).not.toBeInTheDocument();
    expect(within(row).getByText("Search models…")).toBeInTheDocument();
  });

  it("AC-36: features that still have a default keep the default tag and no Not selected tag", async () => {
    renderModels(NO_MODEL);
    const row = await rowOf("Conventions");
    expect(within(row).getByText("default")).toBeInTheDocument();
    expect(within(row).queryByText("Not selected")).not.toBeInTheDocument();
  });

  it("AC-36: once a model is chosen for Risk Brief, the Not selected tag is gone and the model is shown", async () => {
    renderModels(WITH_MODEL);
    const row = await rowOf("Risk Brief");
    expect(await within(row).findByText("acme/model-1")).toBeInTheDocument();
    expect(within(row).queryByText("Not selected")).not.toBeInTheDocument();
  });
});
