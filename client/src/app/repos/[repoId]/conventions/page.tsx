import { ConventionsView } from "./_components/ConventionsView/ConventionsView";

/* Route: /repos/:repoId/conventions (Conventions Extractor). Thin route entry. */
export default async function ConventionsPage({ params }: { params: Promise<{ repoId: string }> }) {
  const { repoId } = await params;
  return <ConventionsView repoId={repoId} />;
}
