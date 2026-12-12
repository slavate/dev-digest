export interface PullRequest {
  number: number;
  title: string;
  draft: boolean;
  labels: string[];
  changedLines: number;
}

export function priorityOf(pull: PullRequest): number {
  const base = pull.labels.includes('hotfix') ? 100 : 10;
  return pull.changedLines > 500 ? base - 5 : base;
}
