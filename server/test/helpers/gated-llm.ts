import { MockLLMProvider, type MockLLMOptions } from '../../src/adapters/mocks.js';
import type { StructuredRequest, StructuredResult } from '@devdigest/shared';

/**
 * An LLM fake whose structured calls block on a gate. `allStarted(n)` resolves when n calls
 * are waiting at the same time, so a test proves parallelism by "every call started before any
 * was released", not by wall-clock timing. `release()` lets every waiting (and later) call finish.
 */
export class GatedLLMProvider extends MockLLMProvider {
  private waiting = 0;
  private openGate!: () => void;
  private readonly gate = new Promise<void>((resolve) => {
    this.openGate = resolve;
  });
  private waiters: { n: number; resolve: () => void }[] = [];

  /** `gateSchema`: only structured calls with this schema name wait (the review call; not the PR-intent call). */
  constructor(id: 'openai' | 'anthropic', opts: MockLLMOptions, private gateSchema = 'Review') {
    super(id, opts);
  }

  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    if (req.schemaName !== this.gateSchema) return super.completeStructured(req);
    this.waiting++;
    this.waiters.filter((w) => this.waiting >= w.n).forEach((w) => w.resolve());
    await this.gate;
    return super.completeStructured(req);
  }

  /** Rejects after `timeoutMs` so a serial executor fails the test instead of hanging it. */
  allStarted(n: number, timeoutMs = 5_000): Promise<void> {
    if (this.waiting >= n) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`only ${this.waiting} of ${n} LLM calls were waiting at once`)),
        timeoutMs,
      );
      this.waiters.push({
        n,
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
      });
    });
  }

  release(): void {
    this.openGate();
  }
}
