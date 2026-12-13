"use client";

import React from "react";
import { diffLineKind } from "./case-draft";
import { HIGHLIGHT_MAX_LINES } from "./constants";
import { s } from "./styles";

const KIND_STYLE = { add: s.lineAdd, del: s.lineDel, hunk: s.lineHunk, plain: s.linePlain } as const;

/** Editable diff: a transparent textarea over a layer that marks added, removed and hunk lines
    (AC-30). Every line is a React text node, never HTML (Untrusted inputs). */
export function DiffEditor({
  value,
  onChange,
  label,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  placeholder: string;
}) {
  const layerRef = React.useRef<HTMLPreElement>(null);
  const lines = React.useMemo(() => value.split("\n"), [value]);
  const marked = lines.length <= HIGHLIGHT_MAX_LINES;
  const layer = React.useMemo(
    () =>
      marked
        ? lines.map((line, i) => (
            <span key={i} style={{ ...s.diffLine, ...KIND_STYLE[diffLineKind(line)] }}>
              {line || " "}
            </span>
          ))
        : null,
    [lines, marked],
  );

  // Moves the layer by the textarea's scroll without a render.
  const syncScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const { scrollLeft, scrollTop } = e.currentTarget;
    if (layerRef.current) layerRef.current.style.transform = `translate(${-scrollLeft}px, ${-scrollTop}px)`;
  };

  return (
    <div style={s.diffWrap}>
      {marked && (
        <pre ref={layerRef} aria-hidden="true" style={s.diffLayer}>
          {layer}
        </pre>
      )}
      <textarea
        aria-label={label}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        wrap="off"
        onChange={(e) => onChange(e.target.value)}
        onScroll={syncScroll}
        style={marked ? { ...s.diffArea, ...s.diffAreaMarked } : s.diffArea}
      />
    </div>
  );
}
