/* RunReviewDropdown — "Pick agents to run" panel (run_review_dropdown.jsx).
   One agent → POST /pulls/:id/review (live status stays on the PR page);
   two or more → a multi-run, and the result page opens. */
"use client";

import React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Icon } from "@devdigest/ui";
import { useAgents } from "../../../../../../../lib/hooks/agents";
import { useRunReview } from "../../../../../../../lib/hooks/reviews";
import { runningMultiRunId, useAgentEstimates, useStartMultiAgentRun } from "../../../../../../../lib/hooks/multi-agent";
import { s } from "./styles";

function AgentRow({ name, on, hint, onToggle }: { name: string; on: boolean; hint: string | null; onToggle: () => void }) {
  const [hover, setHover] = React.useState(false);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      style={s.row(hover)}
      onClick={onToggle}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <span style={s.box(on)}>{on && <Icon.Check size={11} style={{ color: "#fff" }} />}</span>
      <Icon.Cpu size={14} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
      <span style={s.name}>{name}</span>
      {hint && (
        <span className="mono" style={s.est}>
          {hint}
        </span>
      )}
    </button>
  );
}

export function RunReviewDropdown({
  prId,
  size = "sm",
  kind = "primary",
  warnMerged = false,
  onRunStart,
  onRunsStarted,
  onRunSettled,
}: {
  prId: string;
  size?: "sm" | "md" | "lg";
  kind?: "primary" | "secondary";
  /** PR is already merged/closed — dim the trigger and warn, but still allow. */
  warnMerged?: boolean;
  /** Fired the moment a run is kicked off (before it completes). */
  onRunStart?: () => void;
  onRunsStarted?: (runIds: string[]) => void;
  /** Fired when the run request settles (success or error). */
  onRunSettled?: () => void;
}) {
  const t = useTranslations("prReview");
  const router = useRouter();
  const { repoId } = useParams<{ repoId: string }>();
  const { data: agents } = useAgents();
  const run = useRunReview();
  const startMulti = useStartMultiAgentRun();
  const [open, setOpen] = React.useState(false);
  // null = every listed agent is ticked (the state when the panel is first opened).
  const [picked, setPicked] = React.useState<string[] | null>(null);
  const [busyRunId, setBusyRunId] = React.useState<string | null>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);

  const enabled = (agents ?? []).filter((a) => a.enabled);
  const estimates = useAgentEstimates(enabled.map((a) => a.id));
  const ids = enabled.filter((a) => !picked || picked.includes(a.id)).map((a) => a.id); // list order
  const allOn = enabled.length > 0 && ids.length === enabled.length;
  const pending = run.isPending || startMulti.isPending;

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = (id: string) => setPicked(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

  const start = async () => {
    setOpen(false);
    setBusyRunId(null);
    try {
      if (ids.length === 1) {
        onRunStart?.();
        const res = await run.mutateAsync({ prId, agentId: ids[0] });
        onRunsStarted?.(res.runs.map((r) => r.run_id));
      } else {
        const mar = await startMulti.mutateAsync({ prId, agentIds: ids });
        router.push(`/repos/${repoId}/multi-agent/${mar.id}`);
      }
    } catch (e) {
      // Any other error is already shown by the global mutation toast.
      setBusyRunId(runningMultiRunId(e));
    } finally {
      onRunSettled?.();
    }
  };

  const only = enabled.find((a) => a.id === ids[0]);
  const runLabel =
    ids.length === 0
      ? t("runReview.selectAgent")
      : ids.length === 1
        ? t("runReview.runOne", { name: only?.name ?? "" })
        : t("runReview.runMulti", { count: ids.length });

  return (
    <div ref={rootRef} style={s.root}>
      <span
        title={warnMerged ? t("runReview.mergedTooltip") : undefined}
        style={warnMerged ? { opacity: 0.6 } : undefined}
      >
        <Button
          kind={kind}
          size={size}
          iconRight="ChevronDown"
          icon="Sparkles"
          loading={pending}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {pending ? t("runReview.running") : t("runReview.runReview")}
        </Button>
      </span>
      {open && (
        <div style={s.panel}>
          {warnMerged && (
            <div style={s.merged}>
              <Icon.AlertTriangle size={13} style={{ color: "var(--warn)", flexShrink: 0 }} />
              {t("runReview.mergedWarning")}
            </div>
          )}
          <div style={s.head}>
            <span style={s.headTitle}>{t("runReview.pickAgents")}</span>
            <button
              type="button"
              style={s.headAction}
              onClick={() => setPicked(allOn ? [] : enabled.map((a) => a.id))}
            >
              {allOn ? t("runReview.clear") : t("runReview.selectAll")}
            </button>
          </div>
          <div style={s.list}>
            {enabled.map((a) => {
              const e = estimates[a.id];
              return (
                <AgentRow
                  key={a.id}
                  name={a.name}
                  on={ids.includes(a.id)}
                  hint={e ? t("runReview.estimate", { seconds: Math.round(e.ms / 1000) }) : null}
                  onToggle={() => toggle(a.id)}
                />
              );
            })}
          </div>
          <div style={s.run}>
            <Button
              kind="primary"
              size="sm"
              icon={ids.length > 1 ? "Users" : "Play"}
              disabled={ids.length === 0 || pending}
              onClick={start}
              style={{ width: "100%", justifyContent: "center" }}
            >
              {runLabel}
            </Button>
          </div>
          <button
            type="button"
            style={s.configure}
            onClick={() => {
              setOpen(false);
              router.push("/agents");
            }}
          >
            <Icon.Settings size={13} />
            {t("runReview.configureAgents")}
          </button>
        </div>
      )}
      {busyRunId && (
        <div role="alert" style={s.notice}>
          {t("runReview.alreadyRunning")}
          <Link href={`/repos/${repoId}/multi-agent/${busyRunId}`} style={s.noticeLink}>
            {t("runReview.openRun")}
          </Link>
        </div>
      )}
    </div>
  );
}
