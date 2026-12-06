import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReviewFocusItem } from "@devdigest/shared";
import { Providers } from "@/test/brief-fixtures";
import { ReviewFocusCard } from "./ReviewFocusCard";

afterEach(cleanup);

const ITEMS: ReviewFocusItem[] = [
  { file: "src/config.ts", line: 11, reason: "Hardcoded key moved here" },
  { file: "src/billing/charge.ts", line: 42, reason: "Retry logic changed" },
];

function renderCard(items: ReviewFocusItem[]) {
  const onOpenFile = vi.fn();
  render(
    <Providers>
      <ReviewFocusCard items={items} onOpenFile={onOpenFile} />
    </Providers>,
  );
  return onOpenFile;
}

describe("ReviewFocusCard", () => {
  it("AC-31: shows the title, a count badge and the items numbered in stored order as file:line — reason", () => {
    renderCard(ITEMS);
    expect(screen.getByText("Review focus — read these first")).toBeInTheDocument();
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("1src/config.ts:11 — Hardcoded key moved here");
    expect(items[1]).toHaveTextContent("2src/billing/charge.ts:42 — Retry logic changed");
    // the count badge sits outside the list
    expect(screen.getAllByText("2").filter((el) => !screen.getByRole("list").contains(el))).toHaveLength(1);
  });

  it("AC-31: zero items shows the empty text", () => {
    renderCard([]);
    expect(screen.getByText("No specific lines to start from.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("AC-32: clicking an item asks to open that file at that line", async () => {
    const user = userEvent.setup();
    const onOpenFile = renderCard(ITEMS);
    await user.click(screen.getByRole("button", { name: /src\/billing\/charge\.ts:42/ }));
    expect(onOpenFile).toHaveBeenCalledWith("src/billing/charge.ts", 42);
  });

  it("NFR-10: an item's title holds the full path and line", () => {
    renderCard(ITEMS);
    expect(screen.getByRole("button", { name: /src\/config\.ts:11/ })).toHaveAttribute("title", "src/config.ts:11");
  });
});
