/* DocPreviewDrawer — read-only preview of one doc, with an Attached toggle for the owner. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Drawer, ErrorState, Icon, Markdown, Skeleton } from "@devdigest/ui";
import { ApiError } from "@/lib/api";
import { useContextDoc } from "@/lib/hooks/context";
import { CategoryBadge } from "./CategoryBadge";
import { s } from "./styles";

export function DocPreviewDrawer({
  repoId,
  path,
  attached,
  onToggle,
  onClose,
}: {
  repoId: string;
  path: string;
  attached: boolean;
  onToggle: (on: boolean) => void;
  onClose: () => void;
}) {
  const t = useTranslations("context");
  const doc = useContextDoc(repoId, path);
  const notFound = doc.error instanceof ApiError && doc.error.status === 404;
  return (
    <Drawer
      width={720}
      onClose={onClose}
      title={<span className="mono">{path}</span>}
      subtitle={
        doc.data && (
          <span style={s.drawerMeta}>
            <CategoryBadge category={doc.data.category} />
            <span>{t("page.usedBy", { count: doc.data.used_by })}</span>
            <span>{t("page.tokens", { count: doc.data.tokens })}</span>
          </span>
        )
      }
    >
      <div style={s.drawerBody}>
        <Button
          kind="secondary"
          size="sm"
          icon={attached ? "Check" : "Plus"}
          aria-pressed={attached}
          onClick={() => onToggle(!attached)}
        >
          {attached ? t("drawer.attached") : t("drawer.attach")}
        </Button>
        {doc.isError ? (
          notFound ? (
            <ErrorState title={t("drawer.notFoundTitle")} body={t("drawer.notFoundBody", { path })} />
          ) : (
            <ErrorState title={t("drawer.loadError")} onRetry={() => void doc.refetch()} />
          )
        ) : doc.data ? (
          <div style={s.drawerDoc}>
            <Markdown>{doc.data.text}</Markdown>
          </div>
        ) : (
          <Skeleton height={200} />
        )}
      </div>
    </Drawer>
  );
}
