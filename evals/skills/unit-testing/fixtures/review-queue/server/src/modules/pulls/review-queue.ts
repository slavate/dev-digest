import { priorityOf, type PullRequest } from './priority.js';

export interface QueueItem {
  number: number;
  title: string;
  priority: number;
}

export async function loadReviewQueue(repo: string): Promise<QueueItem[]> {
  const response = await fetch(`https://api.github.com/repos/${repo}/pulls?state=open`);
  if (!response.ok) {
    throw new Error(`GitHub responded with ${response.status}`);
  }
  const pulls = (await response.json()) as PullRequest[];
  return pulls
    .filter((pull) => !pull.draft)
    .map((pull) => ({ number: pull.number, title: pull.title, priority: priorityOf(pull) }))
    .sort((a, b) => b.priority - a.priority);
}
