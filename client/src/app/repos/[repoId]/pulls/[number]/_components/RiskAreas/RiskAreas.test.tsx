import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BlastRadius, Risk } from "@devdigest/shared";
import { Providers, risk } from "@/test/brief-fixtures";
import { RiskAreas } from "./RiskAreas";

afterEach(cleanup);

const BLAST: BlastRadius = { changed_symbols: [], downstream: [], summary: "", indexed_sha: "idx9999" };

function renderRisks(risks: Risk[], over: Partial<React.ComponentProps<typeof RiskAreas>> = {}) {
  const onOpenFile = vi.fn();
  render(
    <Providers>
      <RiskAreas
        risks={risks}
        changedFiles={new Set(["src/auth.ts"])}
        blast={BLAST}
        repoFullName="acme/api"
        onOpenFile={onOpenFile}
        {...over}
      />
    </Providers>,
  );
  return onOpenFile;
}

describe("RiskAreas", () => {
  it("U-3: a model-written kind that names an Object.prototype member falls back to the default icon instead of crashing", () => {
    renderRisks([risk({ kind: "constructor", title: "Odd kind" }), risk({ kind: "toString", title: "Other kind" })]);
    expect(screen.getByRole("button", { name: /Odd kind/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Other kind/ })).toBeInTheDocument();
  });

  it("AC-28: a row shows title and file refs; its expand control reveals the explanation and a second activation hides it", async () => {
    const user = userEvent.setup();
    renderRisks([risk({ title: "Token check removed", explanation: "The guard skips verification.", file_refs: ["src/auth.ts"] })]);

    const toggle = screen.getByRole("button", { name: /Token check removed/ });
    expect(screen.getByRole("button", { name: "src/auth.ts" })).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("The guard skips verification.")).not.toBeVisible();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("The guard skips verification.")).toBeVisible();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("The guard skips verification.")).not.toBeVisible();
  });

  it("AC-28, NFR-7: severity is available as text for screen readers, not only as colour", () => {
    renderRisks([risk({ title: "A", severity: "high" }), risk({ title: "B", severity: "medium" }), risk({ title: "C", severity: "low" })]);
    expect(screen.getByRole("button", { name: "A (High severity)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "B (Medium severity)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "C (Low severity)" })).toBeInTheDocument();
  });

  it("AC-28: the kind icon is coloured by severity, one colour per level", () => {
    renderRisks([risk({ title: "A", severity: "high" }), risk({ title: "B", severity: "medium" }), risk({ title: "C", severity: "low" })]);
    const colour = (title: string) => {
      const svg = screen.getByRole("button", { name: new RegExp(`^${title} `) }).closest("li")!.querySelector("svg")!;
      return (svg as unknown as HTMLElement).style.color;
    };
    expect(new Set([colour("A"), colour("B"), colour("C")]).size).toBe(3);
    expect(colour("A")).not.toBe("");
  });

  it("AC-29: clicking a changed-file reference opens that file in Files changed", async () => {
    const user = userEvent.setup();
    const onOpenFile = renderRisks([risk({ file_refs: ["src/auth.ts"] })]);
    await user.click(screen.getByRole("button", { name: "src/auth.ts" }));
    expect(onOpenFile).toHaveBeenCalledWith("src/auth.ts");
  });

  it("AC-29: a caller-only file opens on GitHub at the blast radius indexed_sha, not the PR head", () => {
    const onOpenFile = renderRisks([risk({ file_refs: ["src/callers/use-auth.ts"] })]);
    const link = screen.getByRole("link", { name: "Open src/callers/use-auth.ts on GitHub" });
    expect(link).toHaveAttribute("href", "https://github.com/acme/api/blob/idx9999/src/callers/use-auth.ts");
    expect(link).toHaveAttribute("target", "_blank");
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it("AC-30: zero risks shows the no-risks text", () => {
    renderRisks([]);
    expect(screen.getByText("No notable risks flagged.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("NFR-10: long paths keep the full path in the title attribute", () => {
    const long = "src/some/very/deeply/nested/directory/structure/that/keeps/going/on/auth.ts";
    renderRisks([risk({ file_refs: [long] })], { changedFiles: new Set([long]) });
    expect(screen.getByRole("button", { name: long })).toHaveAttribute("title", long);
  });
});
