import type { FindingRecord, PrBriefRecord, ReviewRecord } from "@devdigest/shared";
import { isCounted, latestFindings } from "../DiffTab/findings-on-diff";

type VerdictReview = ReviewRecord & { verdict: NonNullable<ReviewRecord["verdict"]> };

/** Newest review overall (reviews arrive newest-first) when it carries a verdict; else null (AC-19/20). */
export function verdictReview(reviews: ReviewRecord[]): VerdictReview | null {
  const newest = reviews[0];
  return newest?.verdict ? { ...newest, verdict: newest.verdict } : null;
}

/** Findings that count: latest review per agent, dismissed excluded; blockers = CRITICAL. */
export function countFindings(reviews: ReviewRecord[]): { count: number; blockers: number } {
  const counted: FindingRecord[] = latestFindings(reviews).filter(isCounted);
  return { count: counted.length, blockers: counted.filter((f) => f.severity === "CRITICAL").length };
}

/** The brief was made for another commit than the PR's current head (AC-25). */
export const isOutdated = (brief: PrBriefRecord, headSha: string | null | undefined): boolean =>
  !!headSha && brief.head_sha !== headSha;
