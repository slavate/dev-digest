"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Badge, Button, EmptyState, ErrorState, Icon, SectionLabel, Skeleton } from "@devdigest/ui";
import { intentQueryOptions, useRefreshIntent } from "@/lib/hooks/intent";
import { CONFIDENCE_COLORS, FALLBACK_RISK_ICON, RISK_ICONS } from "./constants";
import { s, tint } from "./styles";

const riskIcon = (kind: string) => (RISK_ICONS as Record<string, keyof typeof Icon>)[kind] ?? FALLBACK_RISK_ICON;

function ScopeColumn({ title, items, mark }: { title: string; items: string[]; mark: "Check" | "X" }) {
  const M = Icon[mark];
  return (
    <div>
      <div style={s.colTitle}>{title}</div>
      <ul style={s.list}>
        {items.map((item) => (
          <li key={item} style={s.item}>
            <M size={13} style={{ flexShrink: 0, marginTop: 3, color: mark === "Check" ? "var(--ok)" : "var(--text-muted)" }} />
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** PR intent (the "why"), derived server-side before each review. */
export function IntentCard({ prId, risks }: { prId: string; /** The brief's Risk areas; replace the intent's own chips when given. */ risks?: React.ReactNode }) {
  const t = useTranslations("prReview");
  const { data, isLoading, isError, refetch } = useQuery(intentQueryOptions(prId));
  const refresh = useRefreshIntent(prId);
  const derive = () => refresh.mutate();

  if (isLoading) {
    return (
      <section style={s.card} aria-busy="true">
        <Skeleton width="30%" />
        <Skeleton height={36} />
        <Skeleton height={60} />
      </section>
    );
  }
  if (isError) {
    return <ErrorState title={t("intent.error")} onRetry={() => void refetch()} />;
  }
  if (!data) {
    return (
      <section style={s.card}>
        <SectionLabel icon="Target">{t("intent.label")}</SectionLabel>
        <EmptyState
          title={t("intent.emptyTitle")}
          body={t("intent.emptyBody")}
          cta={t("intent.derive")}
          onCta={derive}
          ctaLoading={refresh.isPending}
        />
        {refresh.isError && <div role="alert" style={s.sources}>{t("intent.error")}</div>}
      </section>
    );
  }

  const confidence = data.confidence;
  const unclear = confidence === "none";
  return (
    <section style={s.card}>
      <div style={s.head}>
        <SectionLabel icon="Target">{t("intent.label")}</SectionLabel>
        <span style={{ marginLeft: "auto" }}>
          {confidence === "none" ? (
            <Badge>{t("intent.unclear")}</Badge>
          ) : (
            <Badge {...tint(CONFIDENCE_COLORS[confidence])} dot>
              {t(`intent.confidence.${confidence}`)}
            </Badge>
          )}
        </span>
      </div>

      {!unclear && <blockquote style={s.quote}>“{data.intent}”</blockquote>}

      {!unclear && (data.in_scope.length > 0 || data.out_of_scope.length > 0) && (
        <div style={s.columns}>
          <ScopeColumn title={t("intent.inScope")} items={data.in_scope} mark="Check" />
          <ScopeColumn title={t("intent.outOfScope")} items={data.out_of_scope} mark="X" />
        </div>
      )}

      {!unclear && risks != null && (
        <>
          <div style={s.divider} />
          <div>
            <div style={s.colTitle}>{t("intent.riskAreas")}</div>
            {risks}
          </div>
        </>
      )}

      {!unclear && risks == null && data.risk_areas.length > 0 && (
        <>
          <div style={s.divider} />
          <div>
            <div style={s.colTitle}>{t("intent.riskAreas")}</div>
            <div style={s.chips}>
              {data.risk_areas.map((r) => (
                <Badge key={`${r.kind}:${r.label}`} icon={riskIcon(r.kind)} {...tint("var(--warn)")}>
                  {r.label}
                </Badge>
              ))}
            </div>
          </div>
        </>
      )}

      <div style={s.footer}>
        <Button kind="secondary" size="sm" icon="RefreshCw" loading={refresh.isPending} disabled={refresh.isPending} onClick={derive}>
          {t("intent.rederive")}
        </Button>
        {refresh.isError && <span role="alert" style={s.sources}>{t("intent.error")}</span>}
      </div>
    </section>
  );
}
