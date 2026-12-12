import type { z } from 'zod';

export interface Message {
  role: 'system' | 'user';
  content: string;
}

export interface StructuredRequest<T> {
  model: string;
  schemaName: string;
  schema: z.ZodType<T>;
  messages: Message[];
}

export interface StructuredResult<T> {
  data: T;
  tokensIn: number;
  tokensOut: number;
}

export interface LLMProvider {
  readonly id: 'openai' | 'anthropic';
  completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>>;
}
