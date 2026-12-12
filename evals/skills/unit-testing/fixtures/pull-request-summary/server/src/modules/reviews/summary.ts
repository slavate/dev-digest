import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { LLMProvider } from '../../adapters/llm/types.js';

const MAX_DIFF_CHARS = 2000;
const SEVERITIES = ['low', 'medium', 'high'] as const;

const SummarySchema = z.object({
  summary: z.string().min(1),
  risks: z.array(z.object({ title: z.string(), severity: z.enum(SEVERITIES) })),
});

export interface PullRequestSummary {
  id: string;
  createdAt: string;
  summary: string;
  riskCount: number;
  topSeverity: (typeof SEVERITIES)[number] | 'none';
  truncated: boolean;
}

export async function summarizePullRequest(
  llm: LLMProvider,
  input: { title: string; diff: string; model: string },
): Promise<PullRequestSummary> {
  const truncated = input.diff.length > MAX_DIFF_CHARS;
  const { data } = await llm.completeStructured({
    model: input.model,
    schemaName: 'PullRequestSummary',
    schema: SummarySchema,
    messages: [
      { role: 'system', content: 'Summarize the pull request and list its risks.' },
      { role: 'user', content: `${input.title}\n\n${input.diff.slice(0, MAX_DIFF_CHARS)}` },
    ],
  });
  const ranks = data.risks.map((risk) => SEVERITIES.indexOf(risk.severity));
  return {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    summary: data.summary,
    riskCount: data.risks.length,
    topSeverity: ranks.length > 0 ? SEVERITIES[Math.max(...ranks)]! : 'none',
    truncated,
  };
}
