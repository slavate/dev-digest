"use client";

import { useParams } from "next/navigation";
import { MultiAgentResult } from "../_components/MultiAgentResult/MultiAgentResult";

export default function MultiAgentRunPage() {
  const { repoId, multiRunId } = useParams<{ repoId: string; multiRunId: string }>();
  return <MultiAgentResult repoId={repoId} multiRunId={multiRunId} />;
}
