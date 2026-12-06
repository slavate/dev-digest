/* ContextTab — which repo docs an agent or skill uses, and in what prompt order.
   Every toggle or reorder saves immediately (optimistic, rolled back on error). */
"use client";

import React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Badge, Button, Checkbox, EmptyState, ErrorState, Icon, Skeleton, TextInput } from "@devdigest/ui";
import { useActiveRepo } from "@/lib/repo-context";
import { useContextAttachments, useContextListing, useSetContextAttachments } from "@/lib/hooks/context";
import type { ContextOwnerKind } from "@/lib/hooks/context";
import { CategoryBadge } from "./CategoryBadge";
import { DocPreviewDrawer } from "./DocPreviewDrawer";
import { SerializesAs } from "./SerializesAs";
import { TOKEN_WARNING_THRESHOLD } from "./constants";
import { moveItem, toggle } from "./move";
import { s } from "./styles";

const splitPath = (p: string) => {
  const i = p.lastIndexOf("/");
  return { name: p.slice(i + 1), folder: i < 0 ? "" : p.slice(0, i + 1) };
};

export function ContextTab({ owner }: { owner: { kind: ContextOwnerKind; id: string } }) {
  const t = useTranslations("context");
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { activeRepo } = useActiveRepo();
  const repoId = activeRepo?.id ?? "";
  const hasClone = activeRepo?.clone_path != null;
  const listing = useContextListing(hasClone ? repoId : null);
  const attachments = useContextAttachments(owner.kind, owner.id, hasClone ? repoId : null);
  const save = useSetContextAttachments(owner.kind, owner.id, repoId);
  const [filter, setFilter] = React.useState("");
  const [dragPath, setDragPath] = React.useState<string | null>(null);
  const [announce, setAnnounce] = React.useState("");
  const handles = React.useRef(new Map<string, HTMLElement>());
  const refocusPath = React.useRef<string | null>(null);
  const previewPath = search.get("doc");

  // Reordering moves DOM nodes, which can drop focus: give it back to the handle.
  React.useEffect(() => {
    if (!refocusPath.current) return;
    handles.current.get(refocusPath.current)?.focus();
    refocusPath.current = null;
  }, [attachments.data]);

  if (!activeRepo) {
    return (
      <EmptyState
        icon="GitBranch"
        title={t("tab.noRepoTitle")}
        body={t("tab.noRepoBody")}
        cta={t("tab.noRepoLink")}
        onCta={() => router.push("/onboarding")}
      />
    );
  }
  if (!hasClone) {
    return <EmptyState icon="FileText" title={t("tab.noCloneTitle")} body={t("tab.noCloneBody")} />;
  }
  if (listing.isError || attachments.isError) {
    return (
      <ErrorState
        title={t("tab.loadError")}
        onRetry={() => {
          void listing.refetch();
          void attachments.refetch();
        }}
      />
    );
  }
  if (!listing.data || !attachments.data) return <Skeleton height={200} />;

  const files = listing.data.files;
  const { direct, inherited, tokens, block } = attachments.data;
  const byPath = new Map(files.map((f) => [f.path, f]));
  const unattached = files.filter((f) => !direct.includes(f.path)).sort((a, b) => a.path.localeCompare(b.path));
  // Attached rows first, in prompt order (a doc gone from the clone stays as a "missing" row), then the rest.
  const rows = [...direct.map((path) => ({ path, doc: byPath.get(path), attached: true })), ...unattached.map((doc) => ({ path: doc.path, doc, attached: false }))];
  const query = filter.trim().toLowerCase();
  const visible = query ? rows.filter((r) => r.path.toLowerCase().includes(query)) : rows;
  // With rows hidden, "move up" would be ambiguous, so ordering is off while filtering.
  const canReorder = !query;
  const isAgent = owner.kind === "agent";

  const persist = (paths: string[]) => save.mutate(paths);
  const move = (path: string, to: number) => {
    const next = moveItem(direct, direct.indexOf(path), to);
    if (!next) return false;
    persist(next);
    return true;
  };
  const setDoc = (path: string | null) => {
    const sp = new URLSearchParams(search.toString());
    if (path) sp.set("doc", path);
    else sp.delete("doc");
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  };

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <h2 style={s.title}>{isAgent ? t("tab.agentTitle") : t("tab.skillTitle")}</h2>
        <Badge color="var(--accent)" bg="var(--accent-bg)">
          {isAgent
            ? t("tab.agentCount", { attached: direct.length, total: files.length })
            : t("tab.skillCount", { count: direct.length })}
        </Badge>
        <div style={s.filter}>
          <TextInput
            value={filter}
            onChange={setFilter}
            placeholder={t("tab.filter")}
            aria-label={t("tab.filter")}
            suffix={<Icon.Search size={13} style={s.filterIcon} />}
          />
        </div>
      </div>
      <p style={s.hint}>{isAgent ? t("tab.agentHint") : t("tab.skillHint")}</p>
      {files.length === 0 && direct.length === 0 ? (
        <EmptyState icon="FileText" title={t("tab.emptyTitle")} body={t("tab.emptyBody")} />
      ) : (
        <ul style={s.list}>
          {visible.map(({ path, doc, attached }) => {
            const { name, folder } = splitPath(path);
            const missing = attached && !doc;
            return (
              <li
                key={path}
                style={s.row(dragPath === path, missing)}
                onDragOver={(e) => {
                  if (dragPath) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragPath && attached) move(dragPath, direct.indexOf(path));
                  setDragPath(null);
                }}
              >
                {attached && canReorder ? (
                  <span
                    ref={(el) => {
                      if (el) handles.current.set(path, el);
                      else handles.current.delete(path);
                    }}
                    role="button"
                    tabIndex={0}
                    draggable
                    aria-label={t("tab.reorderHandle", { path })}
                    title={t("tab.reorderHandle", { path })}
                    style={s.handle}
                    onDragStart={(e) => {
                      // Firefox won't start a drag without data.
                      e.dataTransfer.setData("text/plain", path);
                      setDragPath(path);
                    }}
                    onDragEnd={() => setDragPath(null)}
                    onKeyDown={(e) => {
                      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                      e.preventDefault();
                      const to = direct.indexOf(path) + (e.key === "ArrowUp" ? -1 : 1);
                      refocusPath.current = path;
                      if (move(path, to)) {
                        setAnnounce(t("tab.moved", { path, position: to + 1, total: direct.length }));
                      }
                    }}
                  >
                    <Icon.Menu size={14} />
                  </span>
                ) : (
                  <span style={s.handlePlaceholder} />
                )}
                {missing ? (
                  <>
                    <span className="mono" style={s.missingPath}>
                      {path}
                    </span>
                    <Badge color="var(--warn)" bg="var(--warn-bg)" icon="AlertTriangle">
                      {t("tab.missing")}
                    </Badge>
                    <Button
                      kind="ghost"
                      size="sm"
                      aria-label={t("tab.detachLabel", { path })}
                      onClick={() => persist(toggle(direct, path, false))}
                    >
                      {t("tab.detach")}
                    </Button>
                  </>
                ) : (
                  <>
                    <div style={s.check}>
                      <Checkbox
                        checked={attached}
                        onChange={(on) => persist(toggle(direct, path, on))}
                        label={
                          <span className="mono" style={s.name}>
                            {name}
                          </span>
                        }
                      />
                    </div>
                    <span className="mono" style={s.folder}>
                      {folder}
                    </span>
                    {doc && <CategoryBadge category={doc.category} />}
                    <Button
                      kind="ghost"
                      size="sm"
                      icon="Eye"
                      aria-label={t("tab.previewLabel", { path })}
                      onClick={() => setDoc(path)}
                    >
                      {t("tab.preview")}
                    </Button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div aria-live="polite" style={s.srOnly}>
        {announce}
      </div>
      {save.isError && (
        <p role="alert" style={s.error}>
          {t("tab.saveError")}
        </p>
      )}
      {isAgent && inherited.length > 0 && (
        <section>
          <div style={s.sectionLabel}>{t("tab.inheritedTitle")}</div>
          <ul style={s.list}>
            {inherited.map((d) => (
              <li key={d.path} style={s.row(false)}>
                <span className="mono" style={s.missingPath}>
                  {d.path}
                </span>
                <Badge>{t("tab.inheritedVia", { skill: d.skill_name })}</Badge>
                <Button
                  kind="ghost"
                  size="sm"
                  icon="Eye"
                  aria-label={t("tab.previewLabel", { path: d.path })}
                  onClick={() => setDoc(d.path)}
                >
                  {t("tab.preview")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!isAgent && <SerializesAs block={block} />}
      <div style={s.footer}>
        <span className="mono">{t("tab.tokens", { count: tokens })}</span>
        {tokens > TOKEN_WARNING_THRESHOLD && (
          <span role="status" style={s.warning}>
            {t("tab.tokensWarning")}
          </span>
        )}
        {isAgent && <span style={s.note}>{t("tab.injectedNote")}</span>}
      </div>
      {previewPath && (
        <DocPreviewDrawer
          repoId={repoId}
          path={previewPath}
          attached={direct.includes(previewPath)}
          onToggle={(on) => persist(toggle(direct, previewPath, on))}
          onClose={() => setDoc(null)}
        />
      )}
    </div>
  );
}
