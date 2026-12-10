import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { PrFile } from "@devdigest/shared";
import shellMessages from "../../../../messages/en/shell.json";
import { FileCard } from "./FileCard";
import type { DiffFocus } from "../focus";

const FILE: PrFile = {
  path: "src/config.ts",
  additions: 1,
  deletions: 0,
  patch: "@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: 'sk_live',\n   redisUrl: x,",
};

// jsdom has no scrollIntoView: stub it and record which element asked to scroll.
const scrolled: Element[] = [];
beforeEach(() => {
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

function renderFocused(focus: DiffFocus | undefined, file: PrFile = FILE) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ shell: shellMessages }}>
      <FileCard file={file} {...(focus ? { focus } : {})} />
    </NextIntlClientProvider>,
  );
}

const isHighlighted = (el: Element) => (el.getAttribute("style") ?? "").includes("--accent-bg");

describe("FileCard focus", () => {
  it("AC-33: a focused line that is rendered gets scrolled to and highlighted for 2 seconds", () => {
    vi.useFakeTimers();
    renderFocused({ file: FILE.path, line: 11 });
    expect(scrolled).toHaveLength(1);
    const row = scrolled[0]!;
    expect(row).toHaveTextContent("stripeKey: 'sk_live',");
    expect(isHighlighted(row)).toBe(true);

    act(() => void vi.advanceTimersByTime(1999));
    expect(isHighlighted(row)).toBe(true);
    act(() => void vi.advanceTimersByTime(1));
    expect(isHighlighted(row)).toBe(false);
  });

  it("AC-33: a focused line that is not rendered scrolls to the file header without highlighting any line", () => {
    renderFocused({ file: FILE.path, line: 500 });
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]).toHaveTextContent(FILE.path);
    expect(scrolled[0]).not.toHaveTextContent("stripeKey");
    const rowWrap = screen.getByText("stripeKey: 'sk_live',").parentElement!.parentElement!;
    expect(isHighlighted(rowWrap)).toBe(false);
  });

  it("AC-33: a focus without a line scrolls to the file header", () => {
    renderFocused({ file: FILE.path });
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]).toHaveTextContent(FILE.path);
  });

  it("AC-33: a card without focus does not scroll", () => {
    renderFocused(undefined);
    expect(scrolled).toHaveLength(0);
  });

  it("AC-32: a large file, which starts collapsed, opens when it is the focus target", () => {
    const large: PrFile = { ...FILE, additions: 500 };
    const { unmount } = renderFocused(undefined, large);
    expect(screen.queryByText("stripeKey: 'sk_live',")).not.toBeInTheDocument();
    unmount();
    renderFocused({ file: large.path, line: 11 }, large);
    expect(screen.getByText("stripeKey: 'sk_live',")).toBeInTheDocument();
  });
});
