import type { EvalConfigSnapshot } from '@devdigest/shared';
import { configHash, snapshotConfig, type SnapshotAgent, type SnapshotLink } from './config.js';

/**
 * SPEC-03 which configuration an eval run or a case run uses (AC-41, AC-48, AC-49). Pure.
 */

/** The promoted configuration of an agent (`eval_agent_state`), when it has one. */
export interface PromotedState {
  promotedConfig: EvalConfigSnapshot | null;
  promotedHash: string | null;
  promotedVersion: number | null;
}

export interface ResolvedConfig {
  snapshot: EvalConfigSnapshot;
  hash: string;
  /** Version label: the promoted run's version, or the agent's current one. */
  version: number;
  isPromoted: boolean;
}

/**
 * `active` = the promoted snapshot when there is one, else the agent as it is now;
 * `current` = the agent as it is now (the Evals tab, single-case runs, Compare AC-51).
 */
export function resolveConfig(
  mode: 'active' | 'current',
  agent: SnapshotAgent & { version: number },
  links: readonly SnapshotLink[],
  state: PromotedState | null | undefined,
): ResolvedConfig {
  if (mode === 'active' && state?.promotedConfig && state.promotedHash) {
    return {
      snapshot: state.promotedConfig,
      hash: state.promotedHash,
      version: state.promotedVersion ?? agent.version,
      isPromoted: true,
    };
  }
  const snapshot = snapshotConfig(agent, links);
  const hash = configHash(snapshot);
  return { snapshot, hash, version: agent.version, isPromoted: hash === state?.promotedHash };
}
