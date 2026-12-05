"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon, MonoLink } from "@devdigest/ui";
import type { BlastRadius, DownstreamImpact } from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";
import { s } from "./styles";
import { symbolLabel } from "./utils";

interface Source {
  repoFullName: string | null;
  sha: string | null | undefined;
}

function SymbolRow({
  impact,
  kind,
  defaultOpen,
  repoFullName,
  sha,
}: { impact: DownstreamImpact; kind: string | undefined; defaultOpen: boolean } & Source) {
  const t = useTranslations("blast");
  const [open, setOpen] = React.useState(defaultOpen);
  const Chevron = open ? Icon.ChevronDown : Icon.ChevronRight;
  return (
    <div>
      <button
        type="button"
        style={{ ...s.rowHead, background: open ? "var(--bg-hover)" : "none" }}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Chevron size={14} />
        <Icon.Code size={14} style={s.symbolIcon} />
        <span className="mono">{symbolLabel(impact.symbol, kind)}</span>
        <span style={s.count}>{t("callerCount", { count: impact.callers.length })}</span>
      </button>
      {open && (
        <div style={s.rowBody}>
          <div style={s.callers}>
            {impact.callers.map((c) => {
              const label = `${c.file}:${c.line}`;
              return (
                <div key={`${label}:${c.name}`} style={s.caller}>
                  <span style={s.tick} aria-hidden />
                  <Icon.CornerDownRight size={14} />
                  {repoFullName && sha ? (
                    <MonoLink href={githubBlobUrl(repoFullName, sha, c.file, c.line)}>{label}</MonoLink>
                  ) : (
                    <span className="mono">{label}</span>
                  )}
                </div>
              );
            })}
          </div>
          {(impact.endpoints_affected.length > 0 || impact.crons_affected.length > 0) && (
            <div style={s.chips}>
              {impact.endpoints_affected.map((e) => (
                <Badge key={`e:${e}`} icon="Globe" mono style={s.endpointChip}>
                  {e}
                </Badge>
              ))}
              {impact.crons_affected.map((c) => (
                <Badge key={`c:${c}`} icon="Clock" mono style={s.cronChip}>
                  {c}
                </Badge>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** One collapsible row per changed symbol; only the first starts expanded. */
export function BlastTree({ data, repoFullName, sha }: { data: BlastRadius } & Source) {
  const t = useTranslations("blast");
  if (data.downstream.length === 0) {
    return <div style={s.muted}>{t("noDownstream", { count: data.changed_symbols.length })}</div>;
  }
  return (
    <div>
      {data.downstream.map((d, i) => (
        <SymbolRow
          key={d.symbol}
          impact={d}
          kind={data.changed_symbols.find((c) => c.name === d.symbol)?.kind}
          defaultOpen={i === 0}
          repoFullName={repoFullName}
          sha={sha}
        />
      ))}
    </div>
  );
}
