/* /repos/:repoId/multi-agent — opens the repo's latest multi-run (running or finished),
   or Configure run when there is none. */
"use client";

import React from "react";
import { useParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ErrorState, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { latestMultiAgentRunQueryOptions } from "@/lib/hooks/multi-agent";

export default function MultiAgentLandingPage() {
  const { repoId } = useParams<{ repoId: string }>();
  const router = useRouter();
  const t = useTranslations("multiAgent");
  const { data, isError, error, refetch } = useQuery(latestMultiAgentRunQueryOptions(repoId));

  React.useEffect(() => {
    if (data) router.replace(`/repos/${repoId}/multi-agent/${data.id ?? "configure"}`);
  }, [data, repoId, router]);

  return (
    <AppShell crumb={[{ label: t("title") }]}>
      {isError ? (
        <ErrorState title={t("loadError")} body={error.message} onRetry={() => refetch()} />
      ) : (
        <div style={{ padding: "28px" }}>
          <Skeleton height={28} width={320} />
        </div>
      )}
    </AppShell>
  );
}
