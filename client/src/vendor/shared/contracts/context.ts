import { z } from 'zod';

/** Project Context: tracked repo Markdown docs attached to agents and skills. */
export const ContextCategory = z.enum(['insights', 'specs', 'docs', 'other']);
export type ContextCategory = z.infer<typeof ContextCategory>;

export const ContextDoc = z.object({
  path: z.string(),
  category: ContextCategory,
  size: z.number().int(),
  tokens: z.number().int(),
});
export type ContextDoc = z.infer<typeof ContextDoc>;

export const ContextListing = z.object({
  files: z.array(ContextDoc),
  synced_at: z.string().nullable(),
});
export type ContextListing = z.infer<typeof ContextListing>;

export const ContextDocContent = ContextDoc.extend({
  text: z.string(),
  used_by: z.number().int(),
});
export type ContextDocContent = z.infer<typeof ContextDocContent>;

export const ContextAttachments = z.object({
  direct: z.array(z.string()),
  inherited: z.array(z.object({ path: z.string(), skill_name: z.string() })),
  tokens: z.number().int(),
  block: z.string().nullable(),
});
export type ContextAttachments = z.infer<typeof ContextAttachments>;

export const SetContextBody = z.object({
  repo_id: z.string().uuid(),
  paths: z.array(z.string()),
});
export type SetContextBody = z.infer<typeof SetContextBody>;
