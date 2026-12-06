/* SerializesAs — what a skill's attached docs look like in the prompt: one `### path`
   heading per doc, bodies collapsed. Text is shown in <pre>, never as HTML. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import { parseBlock } from "./block";
import { s } from "./styles";

export function SerializesAs({ block }: { block: string | null }) {
  const t = useTranslations("context");
  const [open, setOpen] = React.useState<Set<string>>(new Set());
  const docs = parseBlock(block);
  if (docs.length === 0) return null;
  const flip = (path: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  return (
    <section>
      <div style={s.sectionLabel}>{t("tab.serializesAs")}</div>
      <div style={s.serialize}>
        {docs.map((d) => {
          const expanded = open.has(d.path);
          return (
            <div key={d.path}>
              <button
                type="button"
                className="mono"
                aria-expanded={expanded}
                aria-label={t("tab.expand", { path: d.path })}
                style={s.serializeHead}
                onClick={() => flip(d.path)}
              >
                {expanded ? <Icon.ChevronDown size={13} /> : <Icon.ChevronRight size={13} />}
                {`### ${d.path}`}
              </button>
              {expanded && (
                <pre className="mono" style={s.serializePre}>
                  {d.text}
                </pre>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
