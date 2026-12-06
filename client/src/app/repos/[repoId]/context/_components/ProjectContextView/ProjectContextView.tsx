/* ProjectContextView — read-only browser of a repo's tracked Markdown docs. The selected
   doc lives in ?doc= so a link or reload keeps it. */
"use client";

import React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Icon, Skeleton, TextInput } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import { CategoryBadge } from "@/components/context-docs/CategoryBadge";
import { useActiveRepo, useRepoNotFound } from "@/lib/repo-context";
import { useContextListing, useContextResync } from "@/lib/hooks/context";
import { DocPane } from "./DocPane";
import { s } from "./styles";

/** "2 minutes ago", from the browser locale. */
function formatAgo(iso: string): string {
  const mins = Math.round((Date.parse(iso) - Date.now()) / 60_000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (Math.abs(mins) < 60) return rtf.format(mins, "minute");
  if (Math.abs(mins) < 60 * 24) return rtf.format(Math.round(mins / 60), "hour");
  return rtf.format(Math.round(mins / (60 * 24)), "day");
}

export function ProjectContextView({ repoId }: { repoId: string }) {
  const t = useTranslations("context");
  const { activeRepo } = useActiveRepo();
  const repoNotFound = useRepoNotFound(repoId);
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const [filter, setFilter] = React.useState("");
  const hasClone = activeRepo?.clone_path != null;
  const listing = useContextListing(hasClone ? repoId : null);
  const resync = useContextResync(hasClone ? repoId : null);
  const selected = search.get("doc");

  const crumb = [{ label: activeRepo?.full_name ?? "", mono: true }, { label: t("page.crumb") }];
  const select = (path: string) => router.replace(`${pathname}?doc=${encodeURIComponent(path)}`);

  if (repoNotFound) {
    return (
      <AppShell crumb={crumb}>
        <RepoNotFound />
      </AppShell>
    );
  }
  if (activeRepo && !hasClone) {
    return (
      <AppShell crumb={crumb}>
        <EmptyState icon="FileText" title={t("page.noCloneTitle")} body={t("page.noCloneBody")} />
      </AppShell>
    );
  }

  const files = listing.data?.files ?? [];
  const query = filter.trim().toLowerCase();
  const visible = query ? files.filter((f) => f.path.toLowerCase().includes(query)) : files;
  const syncedAt = listing.data?.synced_at;
  const count = files.length;

  function renderPane() {
    if (!listing.data) return null;
    if (!selected) return <div style={s.center}><EmptyState icon="FileText" title={t("page.selectDoc")} /></div>;
    if (!files.some((f) => f.path === selected)) {
      return (
        <div style={s.center}>
          <EmptyState icon="FileText" title={t("page.notFoundTitle")} body={t("page.notFoundBody", { path: selected })} />
        </div>
      );
    }
    return <DocPane key={selected} repoId={repoId} path={selected} />;
  }

  return (
    <AppShell crumb={crumb}>
      <div style={s.layout}>
        <aside style={s.side}>
          <div style={s.sideHead}>
            <span style={s.label}>{t("page.sectionLabel")}</span>
            <span className="mono" style={s.root}>{activeRepo?.full_name}/</span>
            <div style={s.filterRow}>
              <div style={{ flex: 1 }}>
                <TextInput
                  value={filter}
                  onChange={setFilter}
                  placeholder={t("page.filterLabel")}
                  aria-label={t("page.filterLabel")}
                  suffix={<Icon.Search size={13} style={s.filterIcon} />}
                />
              </div>
              <Button
                kind="tertiary"
                size="sm"
                icon="RefreshCw"
                aria-label={t("page.refresh")}
                title={t("page.refresh")}
                loading={listing.isFetching}
                onClick={() => void listing.refetch()}
              />
            </div>
          </div>
          {listing.isError ? (
            <ErrorState title={t("page.loadError")} onRetry={() => void listing.refetch()} />
          ) : !listing.data ? (
            <div style={{ padding: 16 }}>
              <Skeleton height={160} />
            </div>
          ) : count === 0 ? (
            <EmptyState icon="FileText" title={t("page.emptyTitle")} body={t("page.emptyBody")} />
          ) : visible.length === 0 ? (
            <p style={s.noMatch}>{t("page.noMatches", { q: filter.trim() })}</p>
          ) : (
            <ul style={s.list}>
              {visible.map((f) => (
                <li key={f.path}>
                  <button
                    type="button"
                    style={s.item(f.path === selected)}
                    aria-current={f.path === selected ? "true" : undefined}
                    onClick={() => select(f.path)}
                  >
                    <Icon.FileText size={14} />
                    <span className="mono" style={s.itemPath} title={f.path}>
                      {f.path}
                    </span>
                    <CategoryBadge category={f.category} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {listing.data && (
            <div style={s.footer}>
              <span>
                {syncedAt ? t("page.footer", { count, when: formatAgo(syncedAt) }) : t("page.footerNever", { count })}
              </span>
              <Button
                kind="tertiary"
                size="sm"
                icon="GitBranch"
                title={t("page.resyncHint")}
                loading={resync.busy}
                disabled={resync.busy}
                onClick={resync.start}
              >
                {t("page.resync")}
              </Button>
            </div>
          )}
        </aside>
        {renderPane()}
      </div>
    </AppShell>
  );
}
