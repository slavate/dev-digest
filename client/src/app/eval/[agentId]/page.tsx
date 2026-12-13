import { Suspense } from "react";
import { AgentDashboardView } from "./_components/AgentDashboardView/AgentDashboardView";

/* Route: /eval/:agentId (one agent's eval dashboard). Thin route entry; the view reads
   ?period= and ?compare= with useSearchParams, which needs the Suspense boundary for `next build`. */
export default async function AgentEvalPage({ params }: { params: Promise<{ agentId: string }> }) {
  const { agentId } = await params;
  return (
    <Suspense>
      <AgentDashboardView agentId={agentId} />
    </Suspense>
  );
}
