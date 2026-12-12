export type Freshness = 'fresh' | 'aging' | 'stale';

export interface ReviewAge {
  hours: number;
  freshness: Freshness;
}

const HOUR_MS = 60 * 60 * 1000;

export function reviewAge(reviewedAt: Date): ReviewAge {
  const hours = Math.floor((Date.now() - reviewedAt.getTime()) / HOUR_MS);
  if (hours < 0) {
    throw new RangeError('reviewedAt is in the future');
  }
  if (hours < 24) return { hours, freshness: 'fresh' };
  if (hours < 72) return { hours, freshness: 'aging' };
  return { hours, freshness: 'stale' };
}
