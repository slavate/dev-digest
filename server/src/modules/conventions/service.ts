import type { ConventionCandidate } from '@devdigest/shared';
import type { Container } from '../../platform/container.js';
import { NotFoundError, ValidationError } from '../../platform/errors.js';
import { resolveFeatureModel } from '../settings/feature-models.js';
import { ConventionsRepository, type RepoForExtraction } from './repository.js';
import { configPaths, groundCandidates, toConventionDto } from './helpers.js';
import { buildExtractionMessages, ConventionExtraction, MAX_CANDIDATES } from './prompt.js';

const SAMPLE_FILES = 12;
const MAX_CONFIG_FILES = 6;
const EXTRACTION_TIMEOUT_MS = 120_000;

/** Conventions Extractor: sample the clone → one model call → keep only grounded candidates. */
export class ConventionsService {
  private repo: ConventionsRepository;

  constructor(private container: Container) {
    this.repo = new ConventionsRepository(container.db);
  }

  async list(workspaceId: string, repoId: string): Promise<ConventionCandidate[]> {
    await this.requireRepo(workspaceId, repoId);
    return (await this.repo.list(workspaceId, repoId)).map(toConventionDto);
  }

  async extract(workspaceId: string, repoId: string): Promise<ConventionCandidate[]> {
    const repo = await this.requireRepo(workspaceId, repoId);
    if (!repo.clonePath) throw new ValidationError('Repo is not cloned yet');

    const samples = await this.container.repoIntel.getConventionSamples(repoId, SAMPLE_FILES);
    const configs = (await this.readAll(repo, configPaths(samples))).slice(0, MAX_CONFIG_FILES);
    const files = new Map([...configs, ...(await this.readAll(repo, samples))]);
    if (files.size === 0) {
      throw new ValidationError('Nothing to analyze — wait for the repo index to finish');
    }

    const { provider, model } = await resolveFeatureModel(this.container, workspaceId, 'conventions');
    const llm = await this.container.llm(provider);
    const { data } = await llm.completeStructured({
      model,
      schema: ConventionExtraction,
      schemaName: 'ConventionExtraction',
      messages: buildExtractionMessages(files),
      timeoutMs: EXTRACTION_TIMEOUT_MS,
    });

    const accepted = (await this.repo.list(workspaceId, repoId)).filter((r) => r.accepted).map((r) => r.rule);
    const grounded = groundCandidates(data.conventions.slice(0, MAX_CANDIDATES), files, accepted);
    await this.repo.replacePending(workspaceId, repoId, grounded);
    return this.list(workspaceId, repoId);
  }

  async update(
    workspaceId: string,
    id: string,
    patch: { rule?: string; accepted?: boolean },
  ): Promise<ConventionCandidate> {
    const row = await this.repo.update(workspaceId, id, patch);
    if (!row) throw new NotFoundError('Convention not found');
    return toConventionDto(row);
  }

  async delete(workspaceId: string, id: string): Promise<void> {
    if (!(await this.repo.deleteById(workspaceId, id))) {
      throw new NotFoundError('Convention not found');
    }
  }

  private async requireRepo(workspaceId: string, repoId: string): Promise<RepoForExtraction> {
    const repo = await this.repo.getRepo(workspaceId, repoId);
    if (!repo) throw new NotFoundError('Repo not found');
    return repo;
  }

  /** Read paths from the clone (containment-checked by the git port); missing/empty files are skipped. */
  private async readAll(repo: RepoForExtraction, paths: string[]): Promise<[string, string][]> {
    const ref = { owner: repo.owner, name: repo.name };
    const read = await Promise.all(
      paths.map((p) => this.container.git.readFile(ref, p).catch(() => '')),
    );
    return paths.flatMap<[string, string]>((p, i) => {
      const content = read[i];
      return content ? [[p, content]] : [];
    });
  }
}
