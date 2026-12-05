import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { PrFile, PrReviewComment } from "@devdigest/shared";
import shellMessages from "../../../../messages/en/shell.json";
import { FileCard } from "./FileCard";
import type { FileAnnotations } from "../annotations";
import type { DiffCommentApi } from "../comments";

afterEach(cleanup);

const FILE: PrFile = {
  path: "src/config.ts",
  additions: 1,
  deletions: 0,
  patch: "@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: 'sk_live',\n   redisUrl: x,",
};

function renderCard(props: { file?: PrFile; annotations?: FileAnnotations; commenting?: DiffCommentApi }) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ shell: shellMessages }}>
      <FileCard file={props.file ?? FILE} annotations={props.annotations} commenting={props.commenting} />
    </NextIntlClientProvider>,
  );
}

describe("FileCard annotations", () => {
  it("renders the marker label on the annotated row and the content right under it", () => {
    renderCard({
      annotations: {
        lines: new Map([["RIGHT:11", { marker: { color: "red", label: "blocker" }, content: <p>Finding body</p> }]]),
      },
    });
    const row = screen.getByText("stripeKey: 'sk_live',").parentElement!;
    expect(row).toContainElement(screen.getByText("blocker"));
    // content follows the annotated row, and precedes the next context line
    const content = screen.getByText("Finding body");
    expect(row.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const nextLine = screen.getByText("redisUrl: x,");
    expect(content.compareDocumentPosition(nextLine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows an annotation whose line is not in the patch under the file, with its heading", () => {
    renderCard({
      annotations: {
        outsideTitle: "Findings outside the shown diff",
        lines: new Map([["RIGHT:500", { content: <p>Far away finding</p> }]]),
      },
    });
    expect(screen.getByText("Findings outside the shown diff")).toBeInTheDocument();
    expect(screen.getByText("Far away finding")).toBeInTheDocument();
  });

  it("hides outside annotations when comments are hidden and shows them without a commenting prop", () => {
    const annotations: FileAnnotations = {
      outsideTitle: "Findings outside the shown diff",
      lines: new Map([["RIGHT:500", { content: <p>Far away finding</p> }]]),
    };
    const hidden = { comments: [], canComment: false, showComments: false, posting: false, onSubmit: async () => {} };
    const { unmount } = renderCard({ annotations, commenting: hidden });
    expect(screen.queryByText("Far away finding")).not.toBeInTheDocument();
    unmount();
    renderCard({ annotations });
    expect(screen.getByText("Far away finding")).toBeInTheDocument();
  });

  it("keeps the marker label of an in-patch annotation but hides its content when comments are hidden", () => {
    renderCard({
      annotations: {
        lines: new Map([["RIGHT:11", { marker: { color: "red", label: "blocker" }, content: <p>Finding body</p> }]]),
      },
      commenting: { comments: [], canComment: false, showComments: false, posting: false, onSubmit: async () => {} },
    });
    expect(screen.getByText("blocker")).toBeInTheDocument();
    expect(screen.queryByText("Finding body")).not.toBeInTheDocument();
  });

  it("shows no outside heading when every annotation is on a rendered line", () => {
    renderCard({
      annotations: {
        outsideTitle: "Findings outside the shown diff",
        lines: new Map([["RIGHT:11", { content: <p>On the line</p> }]]),
      },
    });
    expect(screen.queryByText("Findings outside the shown diff")).not.toBeInTheDocument();
  });

  it("shows outside annotations for a file without a patch", () => {
    renderCard({
      file: { ...FILE, patch: null },
      annotations: { lines: new Map([["RIGHT:11", { content: <p>Binary file finding</p> }]]) },
    });
    expect(screen.getByText("Binary file finding")).toBeInTheDocument();
  });

  it("renders the dot with its label only when a dot colour is set", () => {
    const { unmount } = renderCard({ annotations: { dot: "red", dotLabel: "Has findings", lines: new Map() } });
    expect(screen.getByRole("img", { name: "Has findings" })).toBeInTheDocument();
    unmount();
    renderCard({ annotations: { dotLabel: "Has findings", lines: new Map() } });
    expect(screen.queryByRole("img", { name: "Has findings" })).not.toBeInTheDocument();
  });

  it("keeps the GitHub comment count separate from the dot", () => {
    const comment: PrReviewComment = {
      id: 1,
      path: FILE.path,
      line: 11,
      original_line: 11,
      side: "RIGHT",
      body: "Looks off",
      user: "bob",
      created_at: "2026-01-01T00:00:00Z",
      html_url: "https://github.com/x",
      in_reply_to_id: null,
      is_outdated: false,
    };
    renderCard({
      annotations: { dot: "red", dotLabel: "Has findings", lines: new Map() },
      commenting: { comments: [comment], canComment: false, showComments: false, posting: false, onSubmit: async () => {} },
    });
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Has findings" })).toBeInTheDocument();
  });
});
