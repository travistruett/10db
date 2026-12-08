import { createHash } from 'node:crypto';
import {
  Delivery,
  EventType,
  LandingProtection,
  type BatchDto,
  type BatchId,
  type ProjectId,
  type ProjectViewDto,
} from '@10db/contracts';
import { getAppSetting, listActiveProjects, setAppSetting, type DbReader } from '@10db/db';
import { z } from 'zod';
import { githubRepoOf, type GithubBudget } from '../github';
import { ghCall, type DeliveryContext } from './context';

// How each base branch lands pull requests (GitHub's merge queue, up-to-date branches, or neither),
// kept as an app setting so a DTO build reads it without the network. The watch's rounds, the daemon's
// start and a read of the project's settings refresh it.

/** How long a stored answer is trusted before a read of the settings asks GitHub again. */
export const PROTECTION_FRESH_MS = 10 * 60_000;

const Stored = z.enum(LandingProtection);

/** The app setting holding one base's protection; names hold `/` and `.`, so they are hashed. */
export function landingProtectionKey(repo: string, branch: string): string {
  const hash = createHash('sha256').update(`${repo}\n${branch}`).digest('hex').slice(0, 16);
  return `landing_protection.${hash}`;
}

/** What was last read for the base; `unknown` before the first read. */
export function readLandingProtection(
  db: DbReader,
  repo: string,
  branch: string,
): LandingProtection {
  const stored = Stored.safeParse(getAppSetting(db, landingProtectionKey(repo, branch)));
  return stored.success ? stored.data : LandingProtection.Unknown;
}

export interface LandingProtections {
  /** The stored answer for the base, never reading GitHub. */
  stored(repo: string, branch: string): LandingProtection;
  /**
   * Reads the base's rules, stores a change and returns what is stored. A read that could not say
   * (`unknown`) never replaces an answer GitHub gave.
   */
  refresh(repo: string, branch: string, signal: AbortSignal): Promise<LandingProtection>;
  /**
   * `refresh`, except that a base whose stored answer is `unknown` is read again only after
   * `PROTECTION_FRESH_MS`: a refused read (a plan without rulesets) is no conditional answer and
   * costs a call each time.
   */
  refreshDue(repo: string, branch: string, signal: AbortSignal): Promise<LandingProtection>;
  /** The batch with its pull request's base protection filled in. */
  withBatch(batch: BatchDto): BatchDto;
  /**
   * The project with its base's protection filled in, from what is stored. A read older than
   * `PROTECTION_FRESH_MS` is started beside it, and its result shows on the next read.
   */
  withProject(project: ProjectViewDto): ProjectViewDto;
  /** Reads each pull-request project's base once, as the daemon starts. */
  refreshProjects(): Promise<void>;
  /** Replaces the batches the landing line is moving or will move, which their cards show. */
  setInLine(batchIds: ReadonlySet<BatchId>): void;
  stop(): void;
}

export function createLandingProtections(
  ctx: Pick<DeliveryContext, 'state' | 'gh' | 'git' | 'clock' | 'logger' | 'networkEnv' | 'limits'>,
  /** The account's rate budget: while it holds reads back, nothing here asks GitHub on its own. */
  budget?: Pick<GithubBudget, 'mayRead'>,
): LandingProtections {
  const logger = ctx.logger.child({ module: 'landing-protection' });
  const stopped = new AbortController();
  /** The GitHub repository of each project, once one of its batches or its remote named it. */
  const repoOfProject = new Map<ProjectId, string>();
  const askedAt = new Map<string, number>();
  let inLine: ReadonlySet<BatchId> = new Set();

  const stored = (repo: string, branch: string): LandingProtection =>
    readLandingProtection(ctx.state.db, repo, branch);

  async function refresh(
    repo: string,
    branch: string,
    signal: AbortSignal,
  ): Promise<LandingProtection> {
    askedAt.set(landingProtectionKey(repo, branch), ctx.clock.now().getTime());
    const was = stored(repo, branch);
    const asked = await ctx.gh.baseLandingRules({ repo, branch }, ghCall(ctx, signal));
    // A read that could not say leaves what GitHub last said, rather than flapping to unknown.
    const read = asked === LandingProtection.Unknown ? was : asked;
    if (read !== was) {
      ctx.state.write((write) => {
        setAppSetting(write, landingProtectionKey(repo, branch), read);
        // The projects on this base show it in their settings.
        for (const project of listActiveProjects(write.tx))
          if (project.baseBranch === branch && repoOfProject.get(project.id) === repo)
            write.emit({
              type: EventType.ProjectChanged,
              entityType: 'project',
              entityId: project.id,
            });
      });
    }
    return read;
  }

  async function refreshDue(
    repo: string,
    branch: string,
    signal: AbortSignal,
  ): Promise<LandingProtection> {
    const at = askedAt.get(landingProtectionKey(repo, branch));
    const now = ctx.clock.now().getTime();
    if (
      stored(repo, branch) === LandingProtection.Unknown &&
      at !== undefined &&
      now - at < PROTECTION_FRESH_MS
    )
      return LandingProtection.Unknown;
    return refresh(repo, branch, signal);
  }

  function refreshBeside(repo: string, branch: string): void {
    const at = askedAt.get(landingProtectionKey(repo, branch));
    if (at !== undefined && ctx.clock.now().getTime() - at < PROTECTION_FRESH_MS) return;
    if (budget?.mayRead(PROTECTION_FRESH_MS, at ?? null) === false) return;
    // Marked before the read, so a settings view that reads often asks once.
    askedAt.set(landingProtectionKey(repo, branch), ctx.clock.now().getTime());
    refresh(repo, branch, stopped.signal).catch((error: unknown) => {
      if (!stopped.signal.aborted)
        logger.warn({ repo, branch, err: error }, 'could not read how a base lands pull requests');
    });
  }

  return {
    stored,
    refresh,
    refreshDue,
    withBatch(batch) {
      const landing =
        batch.repo !== null && batch.prUrl !== null ? stored(batch.repo, batch.baseBranch) : null;
      const waiting = inLine.has(batch.id);
      return landing === batch.landingProtection && waiting === batch.landingInLine
        ? batch
        : { ...batch, landingProtection: landing, landingInLine: waiting };
    },
    withProject(project) {
      const repo =
        repoOfProject.get(project.id) ??
        [project.currentBatch, ...project.openBatches].find((batch) => batch?.repo)?.repo ??
        null;
      if (repo === null || project.delivery !== Delivery.PullRequest) return project;
      repoOfProject.set(project.id, repo);
      refreshBeside(repo, project.baseBranch);
      return { ...project, landingProtection: stored(repo, project.baseBranch) };
    },
    async refreshProjects() {
      const signal = stopped.signal;
      for (const project of listActiveProjects(ctx.state.db)) {
        if (project.delivery !== Delivery.PullRequest || signal.aborted) continue;
        try {
          const repo = githubRepoOf(await ctx.git.pinnedPushUrl(project.repoPath));
          if (repo === null) continue;
          repoOfProject.set(project.id, repo);
          if (budget?.mayRead(PROTECTION_FRESH_MS, null) === false) continue;
          await refresh(repo, project.baseBranch, signal);
        } catch (error) {
          // A project whose remote or rules can't be read now is read when its settings are.
          logger.warn(
            { projectId: project.id, err: error },
            'could not read how a base lands pull requests',
          );
        }
      }
    },
    setInLine(batchIds) {
      const changed = [...batchIds, ...inLine].filter((id) => batchIds.has(id) !== inLine.has(id));
      inLine = batchIds;
      if (changed.length === 0) return;
      // The board reads the flag with the batch, so each batch that gained or lost it is announced.
      ctx.state.write((write) => {
        for (const id of changed)
          write.emit({
            type: EventType.BatchUpdated,
            entityType: 'batch',
            entityId: id,
            data: { changed: ['landing'] },
          });
      });
    },
    stop() {
      stopped.abort();
    },
  };
}
