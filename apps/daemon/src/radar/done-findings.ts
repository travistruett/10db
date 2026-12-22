import type { ProjectId } from '@10db/contracts';
import {
  getProject,
  listUntouchedFindings,
  settleDoneFinding,
  type ResearchFindingRow,
} from '@10db/db';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import type { Git } from '../git';
import type { Logger } from '../log';
import { alreadyUpgraded, upgradeAsk } from './already-done';

/** How often the open findings are checked against what the projects have. */
const CHECK_EVERY_MS = 60 * 60_000;
/** The most of a package.json that is read. */
const MANIFEST_BYTES = 256_000;
/** The manifests one finding is checked against. */
const MANIFESTS_READ = 5;

/** Settles the findings a project no longer needs, so an upgrade already made stops asking for itself. */
export interface DoneFindings {
  /** Checks now, then every hour. */
  start(): void;
  stop(): void;
}

export interface DoneFindingsDeps {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly log: Logger;
  readonly git: Pick<Git, 'fileAt' | 'trackingTip'>;
}

const manifestsOf = (finding: ResearchFindingRow): string[] => {
  const named = finding.evidencePaths.filter((path) => /(?:^|\/)package\.json$/.test(path));
  return named.length === 0 ? ['package.json'] : named.slice(0, MANIFESTS_READ);
};

export function createDoneFindings(deps: DoneFindingsDeps): DoneFindings {
  const { state, clock, log, git } = deps;
  let timer: Timer | null = null;
  let stopped = false;
  const isStopped = (): boolean => stopped;

  /** The manifests as the project's base branch has them: at origin when it was fetched, else here. */
  const read = async (projectId: ProjectId, paths: readonly string[]): Promise<string[]> => {
    const { repoPath, baseBranch } = getProject(state.db, projectId);
    const tip = (await git.trackingTip(repoPath, baseBranch)) ?? `refs/heads/${baseBranch}`;
    const files = await Promise.all(
      paths.map((path) => git.fileAt(repoPath, tip, path, MANIFEST_BYTES)),
    );
    return files.flatMap((file) => (file.kind === 'file' ? [file.text] : []));
  };

  const check = async (): Promise<void> => {
    for (const finding of listUntouchedFindings(state.db)) {
      if (isStopped()) return;
      const ask = upgradeAsk(`${finding.title}\n${finding.nextStep}`);
      if (ask === null || finding.projectId === null) continue;
      try {
        const about = [finding.title, finding.whatChanged, ...finding.sources.map((s) => s.title)];
        const manifests = await read(finding.projectId, manifestsOf(finding));
        if (isStopped() || !alreadyUpgraded(ask, about.join('\n'), manifests)) continue;
        state.write((ctx) => settleDoneFinding(ctx, finding.id));
      } catch (error) {
        log.warn({ err: error, findingId: finding.id }, 'a radar finding could not be checked');
      }
    }
  };

  const run = (): void => {
    timer = null;
    void check()
      .catch((error: unknown) => {
        log.error({ err: error }, 'the open radar findings could not be checked');
      })
      .finally(() => {
        if (!stopped) timer = clock.setTimeout(run, CHECK_EVERY_MS);
      });
  };

  return {
    start: run,
    stop() {
      stopped = true;
      timer?.cancel();
    },
  };
}
