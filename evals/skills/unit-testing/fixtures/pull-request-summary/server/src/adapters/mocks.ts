import type { LLMProvider, StructuredRequest, StructuredResult } from './llm/types.js';

export interface MockLLMOptions {
  structured?: unknown;
}

export class MockLLMProvider implements LLMProvider {
  readonly id: 'openai' | 'anthropic';
  public calls: { method: string; req: unknown }[] = [];

  constructor(
    id: 'openai' | 'anthropic' = 'openai',
    private opts: MockLLMOptions = {},
  ) {
    this.id = id;
  }

  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.calls.push({ method: 'completeStructured', req });
    return {
      data: req.schema.parse(this.opts.structured ?? {}),
      tokensIn: 100,
      tokensOut: 50,
    };
  }
}
