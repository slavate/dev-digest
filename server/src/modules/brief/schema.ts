import { z } from 'zod';
import { Risk, ReviewFocusItem } from '@devdigest/shared';

/**
 * Model output for the brief call. No numeric/array bounds (OpenAI strict mode rejects
 * some JSON-schema keywords): caps and path/line checks are enforced in `grounding.ts`.
 */
export const BriefExtraction = z.object({
  summary: z.string(),
  risks: z.array(Risk),
  review_focus: z.array(ReviewFocusItem),
});
export type BriefExtraction = z.infer<typeof BriefExtraction>;
