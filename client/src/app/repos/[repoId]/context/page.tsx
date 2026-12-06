import { ProjectContextView } from "./_components/ProjectContextView/ProjectContextView";

/* Route: /repos/:repoId/context (Project Context: the repo's Markdown docs, read-only). Thin route entry. */
export default async function ProjectContextPage({ params }: { params: Promise<{ repoId: string }> }) {
  const { repoId } = await params;
  return <ProjectContextView repoId={repoId} />;
}
