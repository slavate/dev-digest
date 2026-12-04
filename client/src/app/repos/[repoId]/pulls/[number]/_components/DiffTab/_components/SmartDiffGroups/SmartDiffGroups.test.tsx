import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { PrFile } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/prReview.json";
import shellMessages from "../../../../../../../../../../messages/en/shell.json";
import type { FileGroup } from "../../smart-diff";
import { SmartDiffGroups } from "./SmartDiffGroups";

afterEach(cleanup);

const file = (path: string): PrFile => ({ path, additions: 1, deletions: 0, patch: null });

const GROUPS: FileGroup[] = [
  { role: "core", files: [file("src/a.ts"), file("src/b.ts")] },
  { role: "tests", files: [file("src/a.test.ts")] },
  { role: "wiring", files: [file("vite.config.ts")] },
  { role: "docs", files: [file("docs/guide.md")] },
  { role: "boilerplate", files: [file("pnpm-lock.yaml")] },
];

function renderGroups(flagged: React.ComponentProps<typeof SmartDiffGroups>["flagged"] = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ prReview: messages, shell: shellMessages }}>
      <SmartDiffGroups groups={GROUPS} flagged={flagged} />
    </NextIntlClientProvider>,
  );
}

const header = (label: RegExp) => screen.getByRole("button", { name: label });

describe("SmartDiffGroups", () => {
  it("lists the groups in order core, tests, wiring, docs, boilerplate", () => {
    renderGroups();
    const labels = screen.getAllByRole("button").map((b) => b.textContent ?? "");
    expect(labels.map((l) => ["Core", "Tests", "Wiring", "Docs", "Boilerplate"].findIndex((r) => l.startsWith(r)))).toEqual([
      0, 1, 2, 3, 4,
    ]);
  });

  it("hides docs and boilerplate files until their header is clicked", async () => {
    const user = userEvent.setup();
    renderGroups();
    expect(screen.getByText("src/a.ts")).toBeInTheDocument();
    expect(screen.queryByText("docs/guide.md")).not.toBeInTheDocument();
    expect(screen.queryByText("pnpm-lock.yaml")).not.toBeInTheDocument();
    expect(header(/^Docs/)).toHaveAttribute("aria-expanded", "false");

    await user.click(header(/^Docs/));
    expect(screen.getByText("docs/guide.md")).toBeInTheDocument();
    expect(header(/^Docs/)).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("pnpm-lock.yaml")).not.toBeInTheDocument();
  });

  it("collapses an open group when its header is clicked", async () => {
    const user = userEvent.setup();
    renderGroups();
    await user.click(header(/^Core/));
    expect(screen.queryByText("src/a.ts")).not.toBeInTheDocument();
  });

  it("shows ● K with the number of flagged files and no badge when none are flagged", () => {
    renderGroups({ core: { count: 2, color: "red" } });
    expect(header(/^Core/)).toHaveTextContent("● 2");
    expect(header(/^Tests/)).not.toHaveTextContent("●");
  });

  it("shows the flagged count, not the file count, when only some files are flagged", () => {
    renderGroups({ core: { count: 1, color: "red" } }); // core has 2 files
    expect(header(/^Core/)).toHaveTextContent("● 1");
    expect(header(/^Core/)).toHaveTextContent("2 files");
  });

  it("keeps the group header pinned while scrolling", () => {
    renderGroups();
    expect(header(/^Core/)).toHaveStyle({ position: "sticky" });
  });
});
