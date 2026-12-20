"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { AppShell } from "@/components/app-shell";
import { ConfigureRun } from "../_components/ConfigureRun/ConfigureRun";

export default function ConfigureRunPage() {
  const { repoId } = useParams<{ repoId: string }>();
  const t = useTranslations("multiAgent");
  return (
    <AppShell crumb={[{ label: t("title"), href: `/repos/${repoId}/multi-agent` }, { label: t("configureRun") }]}>
      <ConfigureRun repoId={repoId} />
    </AppShell>
  );
}
