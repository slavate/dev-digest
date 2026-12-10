/* FileCard — one collapsible file in the diff: header (path, +/- stat, comment
   count) and, when open, its parsed lines plus any outdated comments. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { PrFile } from "@/lib/types";
import { AUTO_EXPAND_MAX_LINES } from "../constants";
import { parsePatch, type Line } from "../helpers";
import {
  buildThreads,
  keysForLine,
  partitionThreads,
  type CommentThread,
  cs,
  type DiffCommentApi,
} from "../comments";
import type { FileAnnotations, LineAnnotation } from "../annotations";
import { FOCUS_HIGHLIGHT_MS, type DiffFocus } from "../focus";
import { s, chevronFor } from "../styles";
import { CodeLine } from "../CodeLine";
import { OutdatedComments } from "../OutdatedComments";

/** Threads anchored to a given parsed line (RIGHT=new, LEFT=old). */
function threadsForLine(ln: Line, matched: Map<string, CommentThread[]>): CommentThread[] {
  if (matched.size === 0) return [];
  const out: CommentThread[] = [];
  for (const key of keysForLine(ln)) {
    const list = matched.get(key);
    if (list) out.push(...list);
  }
  return out;
}

/** The annotation attached to a parsed line, if any (RIGHT=new, LEFT=old). */
function annotationForLine(ln: Line, annotations?: FileAnnotations): LineAnnotation | undefined {
  if (!annotations) return undefined;
  for (const key of keysForLine(ln)) {
    const a = annotations.lines.get(key);
    if (a) return a;
  }
  return undefined;
}

export function FileCard({
  file,
  commenting,
  annotations,
  focus,
}: {
  file: PrFile;
  commenting?: DiffCommentApi;
  annotations?: FileAnnotations;
  /** Set when this file is the navigation target: starts open, scrolls into view. */
  focus?: DiffFocus;
}) {
  const t = useTranslations("shell");
  const [open, setOpen] = React.useState(
    !!focus || (file.additions ?? 0) + (file.deletions ?? 0) <= AUTO_EXPAND_MAX_LINES
  );
  const lines = React.useMemo(() => parsePatch(file.patch), [file.patch]);

  // Scroll target: the focused line when it is rendered in the patch, else the file header (refs, no selectors).
  const headerRef = React.useRef<HTMLDivElement>(null);
  const lineRef = React.useRef<HTMLDivElement>(null);
  const focusFile = focus?.file;
  const focusLine = focus?.line;
  const focusIdx = focusLine ? lines.findIndex((ln) => ln.kind !== "hunk" && ln.newNo === focusLine) : -1;
  const [highlight, setHighlight] = React.useState(false);
  // Runs on every mount: the Smart Diff swap remounts the cards, so the scroll repeats there.
  React.useEffect(() => {
    if (!focusFile) return;
    const target = lineRef.current ?? headerRef.current;
    target?.scrollIntoView?.({ block: "center" }); // jsdom has no scrollIntoView
    if (!lineRef.current) return;
    setHighlight(true);
    const timer = setTimeout(() => setHighlight(false), FOCUS_HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [focusFile, focusLine]);

  // Group this file's comments into threads, then split into ones we can anchor
  // to a rendered line vs. "outdated" (GitHub dropped the line / it's not here).
  const comments = commenting?.comments;
  const renderedKeys = React.useMemo(() => {
    const keys = new Set<string>();
    for (const ln of lines) for (const k of keysForLine(ln)) keys.add(k);
    return keys;
  }, [lines]);
  const { matched, outdated } = React.useMemo(() => {
    if (!comments) return { matched: new Map<string, CommentThread[]>(), outdated: [] };
    const fileThreads = buildThreads(comments.filter((c) => c.path === file.path));
    return partitionThreads(fileThreads, renderedKeys);
  }, [comments, file.path, renderedKeys]);
  // Annotations whose line isn't in this patch (or the patch is missing): shown under the file.
  const outside = annotations ? [...annotations.lines].filter(([key]) => !renderedKeys.has(key)) : [];

  const commentCount = commenting
    ? commenting.comments.filter((c) => c.path === file.path).length
    : 0;

  return (
    <div style={s.fileCard}>
      <div ref={headerRef} onClick={() => setOpen((o) => !o)} style={s.fileHeader}>
        <Icon.ChevronRight size={13} style={chevronFor(open)} />
        <Icon.FileText size={14} style={s.fileIcon} />
        <span className="mono" style={s.filePath}>
          {file.path}
        </span>
        {annotations?.dot && (
          <span
            role="img"
            aria-label={annotations.dotLabel}
            title={annotations.dotLabel}
            style={{ ...s.fileDot, background: annotations.dot }}
          />
        )}
        <span className="mono tnum" style={s.fileStat}>
          <span style={s.addText}>+{file.additions}</span>{" "}
          <span style={s.delText}>−{file.deletions}</span>
        </span>
        {commentCount > 0 && (
          <span
            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--text-muted)" }}
          >
            <Icon.MessageSquare size={12} />
            {commentCount}
          </span>
        )}
      </div>
      {open && (
        <div style={s.fileBody}>
          {lines.length === 0 ? (
            <div style={s.noDiff}>{t("diffViewer.noDiffText")}</div>
          ) : (
            lines.map((ln, i) => (
              <CodeLine
                key={i}
                ln={ln}
                path={file.path}
                threads={threadsForLine(ln, matched)}
                commenting={commenting}
                annotation={annotationForLine(ln, annotations)}
                {...(i === focusIdx ? { focusRef: lineRef, highlight } : {})}
              />
            ))
          )}
          {outside.length > 0 && (!commenting || commenting.showComments) && (
            <div style={cs.outdatedWrap}>
              {annotations?.outsideTitle && <span style={cs.outdatedTitle}>{annotations.outsideTitle}</span>}
              {outside.map(([key, a]) => (
                <React.Fragment key={key}>{a.content}</React.Fragment>
              ))}
            </div>
          )}
          {commenting && commenting.showComments && <OutdatedComments threads={outdated} />}
        </div>
      )}
    </div>
  );
}
