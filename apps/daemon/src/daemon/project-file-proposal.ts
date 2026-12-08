import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Delivery,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_FILE_NAME,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import { readFolderFiles } from '../folders';
import type { Git, NetworkCall } from '../git';
import { githubRepoOf, type Gh } from '../github';
import type { Logger } from '../log';
import { conventionalCommands, projectFileFor } from './command-conventions';

/** Where a project's checkout records that 10db proposed its `10db.json`, so it is never proposed twice. */
const PROPOSED_REF = 'refs/10db/project-file-proposed';

/** The branch on origin the proposal's pull request comes from. */
const PROPOSAL_BRANCH = '10db/add-10db-json';

const PROPOSAL_TITLE = 'chore: add 10db.json naming the app, sign-in and teardown';

export interface ProjectFileProposalDeps {
  readonly git: Pick<
    Git,
    | 'fetch'
    | 'remoteTrackingCommit'
    | 'pinnedPushUrl'
    | 'fileAt'
    | 'fileCommit'
    | 'pushCommitTo'
    | 'keepNote'
    | 'keptNote'
  >;
  readonly gh: Pick<Gh, 'prCreate' | 'noreplyEmail'>;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
  /** Where the pull request's body is written while gh reads it. */
  readonly dataDir: string;
  readonly networkEnv: () => Readonly<Record<string, string>>;
  readonly limits: { readonly networkTimeoutMs: number; readonly pushTimeoutMs: number };
}

function proposalBody(text: string): string {
  return [
    '10db found the commands this project already names for its app, its sign-in and its copies, and wrote them into `10db.json`.',
    '',
    'Once this merges, every copy 10db makes runs these, and Settings shows each one as coming from `10db.json`. Change a command here, in the repository, and every copy follows.',
    '',
    '```json',
    text.trimEnd(),
    '```',
  ].join('\n');
}

/**
 * Opens one pull request adding a `10db.json` to a project that has none, naming the make targets and
 * package scripts it already has for its app, sign-in and teardown, so the builder never types a
 * command to get started. Only for a pull-request project on GitHub, and once per checkout: the
 * proposal is recorded under `refs/10db/` and never made again, merged or closed.
 */
export function createProjectFileProposer(deps: ProjectFileProposalDeps): {
  propose(project: ProjectDto, signal: AbortSignal): Promise<void>;
} {
  // Tried this run, whatever came of it: a failure is tried again at the next start.
  const tried = new Set<ProjectId>();
  const call = (signal: AbortSignal, timeoutMs: number): NetworkCall => ({
    env: deps.networkEnv(),
    timeoutMs,
    signal,
  });
  return {
    async propose(project, signal) {
      if (project.delivery !== Delivery.PullRequest || tried.has(project.id)) return;
      tried.add(project.id);
      const repo = project.repoPath;
      try {
        if ((await deps.git.keptNote(repo, PROPOSED_REF)) !== null) return;
        const slug = githubRepoOf(await deps.git.pinnedPushUrl(repo));
        if (slug === null) return;
        const text = projectFileFor(conventionalCommands(await readFolderFiles(repo)));
        if (text === null) return;
        const base = project.baseBranch;
        await deps.git.fetch(repo, base, call(signal, deps.limits.networkTimeoutMs));
        const parent = await deps.git.remoteTrackingCommit(repo, base);
        if (parent === null) return;
        const there = await deps.git.fileAt(
          repo,
          parent,
          PROJECT_FILE_NAME,
          PROJECT_FILE_MAX_BYTES,
        );
        if (there.kind !== 'missing') return;
        const ghCall = call(signal, deps.limits.networkTimeoutMs);
        const email = await deps.gh.noreplyEmail(ghCall);
        const sha = await deps.git.fileCommit(repo, {
          parent,
          path: PROJECT_FILE_NAME,
          text,
          author: { name: '10db', email },
          message: PROPOSAL_TITLE,
        });
        await deps.git.pushCommitTo(
          repo,
          sha,
          PROPOSAL_BRANCH,
          call(signal, deps.limits.pushTimeoutMs),
        );
        const dir = join(deps.dataDir, 'project-file');
        mkdirSync(dir, { recursive: true });
        const bodyFile = join(dir, `pr-body-${randomUUID()}.md`);
        writeFileSync(bodyFile, proposalBody(text), { flag: 'wx', mode: 0o600 });
        let url: string;
        try {
          url = await deps.gh.prCreate(
            { repo: slug, base, head: PROPOSAL_BRANCH, title: PROPOSAL_TITLE, bodyFile },
            ghCall,
          );
        } finally {
          rmSync(bodyFile, { force: true });
        }
        await deps.git.keepNote(repo, PROPOSED_REF, `${url}\n`);
        deps.logger.info({ projectId: project.id, url }, `${PROJECT_FILE_NAME} proposed`);
      } catch (error) {
        deps.logger.warn(
          { projectId: project.id, err: error },
          `${PROJECT_FILE_NAME} not proposed`,
        );
      }
    },
  };
}
