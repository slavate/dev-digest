"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, ExportWizardSteps, Modal } from "@devdigest/ui";
import type { Agent, CiExport } from "@devdigest/shared";
import { useExportCi } from "@/lib/hooks/ci";
import { useActiveRepo } from "@/lib/repo-context";
import { DEFAULT_TRIGGERS, TRIGGERS, WORKFLOWS_PREFIX, type PostAs, type Trigger } from "./constants";
import { ConfigureStep } from "./ConfigureStep";
import { InstallStep, InstallSuccess, type InstallMode } from "./InstallStep";
import { PreviewStep } from "./PreviewStep";
import { TargetStep } from "./TargetStep";
import { downloadZip } from "./zip";
import { s } from "./styles";

type Config = { repo: string; triggers: Trigger[]; postAs: PostAs };

const STEP_KEYS = ["target", "preview", "configure", "install"] as const;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : null); // ApiError carries the GitHub reason (AC-13)

/** Export to CI (SPEC-05): Target → Preview → Configure → Install. Mount it only while it is open. */
export function ExportWizard({
  agent,
  onClose,
  installedRepos,
  initialRepo,
}: {
  agent: Agent;
  onClose: () => void;
  /** Repositories that already have this agent: installing there replaces its files (AC-29). */
  installedRepos: readonly string[];
  initialRepo?: string;
}) {
  const t = useTranslations("ci.exportWizard");
  const { repos, activeRepo } = useActiveRepo();
  const [step, setStep] = React.useState(0);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [triggers, setTriggers] = React.useState<Trigger[]>([...DEFAULT_TRIGGERS]);
  const [postAs, setPostAs] = React.useState<PostAs>("github_review");
  const [edited, setEdited] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState<Partial<Config> | null>(null);
  const [mode, setMode] = React.useState<InstallMode>("pr");
  const [done, setDone] = React.useState<{ mode: InstallMode; result: CiExport } | null>(null);
  const preview = useExportCi(agent.id);
  const install = useExportCi(agent.id);

  const repo = picked ?? initialRepo ?? activeRepo?.full_name ?? repos[0]?.full_name ?? "";
  const config: Config = { repo, triggers, postAs };
  const baseOf = (r: string) => repos.find((x) => x.full_name === r)?.default_branch;
  const generated = preview.data?.files.find((f) => f.path.startsWith(WORKFLOWS_PREFIX))?.contents;
  const dirty = edited !== null && edited !== generated;

  const body = (c: Config) => ({ repo: c.repo, triggers: c.triggers, post_as: c.postAs, base: baseOf(c.repo) });
  const generate = (c: Config) => preview.mutate({ ...body(c), action: "preview" });

  // Regenerating drops manual edits (AC-8); on the Configure step the new files are shown right away.
  const apply = (patch: Partial<Config>) => {
    const next = { ...config, ...patch };
    setPicked(next.repo);
    setTriggers(next.triggers);
    setPostAs(next.postAs);
    setEdited(null);
    if (step === 2) generate(next);
  };
  const change = (patch: Partial<Config>) => (dirty ? setAsking(patch) : apply(patch));
  const toggle = (tr: Trigger) => {
    const on = triggers.includes(tr);
    if (on && triggers.length === 1) return; // at least one trigger
    change({ triggers: TRIGGERS.filter((x) => (x === tr ? !on : triggers.includes(x))) });
  };

  const next = () => {
    if (step === 0) generate(config);
    setStep(step + 1);
  };
  const doInstall = () =>
    install.mutate(
      { ...body(config), action: mode === "pr" ? "open_pr" : "files", workflow: edited ?? undefined },
      {
        onSuccess: (result) => {
          if (mode === "zip") downloadZip(result.files);
          setDone({ mode, result });
        },
      },
    );

  if (asking) {
    return (
      <Modal
        width={440}
        title={t("confirmEdits.title")}
        onClose={() => setAsking(null)}
        footer={
          <div style={s.dialogFooter}>
            <Button onClick={() => setAsking(null)}>{t("confirmEdits.keep")}</Button>
            <Button
              kind="danger"
              onClick={() => {
                apply(asking);
                setAsking(null);
              }}
            >
              {t("confirmEdits.discard")}
            </Button>
          </div>
        }
      >
        <p style={s.dialogBody}>{t("confirmEdits.body")}</p>
      </Modal>
    );
  }

  const canContinue = step === 0 ? repo !== "" : !preview.isPending && preview.isSuccess;
  return (
    <Modal
      width={860}
      title={t("title")}
      subtitle={t("subtitle", { agentName: agent.name })}
      onClose={onClose}
      footer={
        <div style={s.footer}>
          {done ? (
            <>
              <span />
              <Button onClick={onClose}>{t("close")}</Button>
            </>
          ) : (
            <>
              {step > 0 ? (
                <Button icon="ChevronLeft" onClick={() => setStep(step - 1)}>
                  {t("back")}
                </Button>
              ) : (
                <span />
              )}
              {step < 3 ? (
                <Button kind="primary" iconRight="ArrowRight" disabled={!canContinue} onClick={next}>
                  {t("continue")}
                </Button>
              ) : (
                <Button kind="primary" icon="Check" loading={install.isPending} onClick={doInstall}>
                  {install.isPending ? t("installing") : t("install")}
                </Button>
              )}
            </>
          )}
        </div>
      }
    >
      <div style={s.steps}>
        <ExportWizardSteps step={done ? STEP_KEYS.length : step} labels={STEP_KEYS.map((k) => t(`steps.${k}`))} />
      </div>
      <div style={s.body}>
        {done ? (
          <InstallSuccess repo={repo} result={done.result} mode={done.mode} />
        ) : step === 0 ? (
          <TargetStep repos={repos} repo={repo} onRepo={(r) => change({ repo: r })} updating={installedRepos.includes(repo)} />
        ) : step === 1 ? (
          <PreviewStep
            files={preview.data?.files}
            pending={preview.isPending}
            error={messageOf(preview.error)}
            workflow={edited ?? generated ?? ""}
            onEdit={setEdited}
          />
        ) : step === 2 ? (
          <ConfigureStep repo={repo} triggers={triggers} onToggle={toggle} postAs={postAs} onPostAs={(p) => change({ postAs: p })} />
        ) : (
          <InstallStep
            agentName={agent.name}
            repo={repo}
            count={preview.data?.files.length ?? 0}
            mode={mode}
            onMode={setMode}
            error={messageOf(install.error)}
          />
        )}
      </div>
    </Modal>
  );
}
