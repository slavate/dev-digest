import { eq } from 'drizzle-orm';
import {
  FEATURE_MODELS,
  FeatureModelChoice,
  type FeatureModelId,
} from '@devdigest/shared';
import type { Container } from '../../platform/container.js';
import { ConfigError } from '../../platform/errors.js';
import * as t from '../../db/schema.js';
import { rowsToSettings } from './helpers.js';

/**
 * Per-feature model configuration.
 *
 * System LLM features (onboarding, intent, risk brief, conformance, conventions)
 * read their provider/model from the workspace's Settings instead of a hardcoded
 * module constant. When the workspace hasn't chosen one, we fall back to the
 * registry default in `FEATURE_MODELS` — which mirrors each module's old
 * constant, so behaviour is unchanged until a model is explicitly picked.
 */

const DEFAULTS = Object.fromEntries(
  FEATURE_MODELS.flatMap((f) =>
    f.defaultProvider && f.defaultModel ? [[f.id, { provider: f.defaultProvider, model: f.defaultModel }]] : [],
  ),
) as Partial<Record<FeatureModelId, FeatureModelChoice>>;

/** The registry default (provider+model) for a feature — no DB read; undefined when it has none (risk_brief). */
export function defaultFeatureModel(id: FeatureModelId): FeatureModelChoice | undefined {
  return DEFAULTS[id];
}

/**
 * The workspace's override for `id`, or `undefined` when unset/invalid. Callers
 * that keep their own dynamic default (e.g. conventions) use this directly so
 * that default is preserved; callers with a static default use
 * `resolveFeatureModel` instead.
 */
export async function getFeatureModelOverride(
  container: Container,
  workspaceId: string,
  id: FeatureModelId,
): Promise<FeatureModelChoice | undefined> {
  const rows = await container.db
    .select({ key: t.settings.key, value: t.settings.value })
    .from(t.settings)
    .where(eq(t.settings.workspaceId, workspaceId));
  const fm = (rowsToSettings(rows) as { feature_models?: Record<string, unknown> }).feature_models;
  const parsed = FeatureModelChoice.safeParse(fm?.[id]);
  return parsed.success ? parsed.data : undefined;
}

/** Resolve `id` to a concrete provider+model: workspace override, else registry default; ConfigError when neither exists. */
export async function resolveFeatureModel(
  container: Container,
  workspaceId: string,
  id: FeatureModelId,
): Promise<FeatureModelChoice> {
  const choice = (await getFeatureModelOverride(container, workspaceId, id)) ?? DEFAULTS[id];
  if (!choice) {
    const label = FEATURE_MODELS.find((f) => f.id === id)?.label ?? id;
    throw new ConfigError(`No model is chosen for ${label}: choose a model for ${label} in Settings → Models.`);
  }
  return choice;
}
