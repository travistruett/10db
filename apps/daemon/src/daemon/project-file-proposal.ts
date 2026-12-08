import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Delivery,
  parseProjectFile,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_FILE_NAME,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import type { FolderFiles } from '../folders';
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
    | 'folderAt'
    | 'fileCommit'
    | 'pushCommitTo'
    | 'keepNote'
    | 'keptNote'
  >;
  readonly gh: Pick<Gh, 'prView' | 'prCreate' | 'noreplyEmail'>;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
  /** Where the pull request's body is written while gh reads it. */
  readonly dataDir: string;
  readonly networkEnv: () => Readonly<Record<string, string>>;
  readonly limits: { readonly networkTimeoutMs: number; readonly pushTimeoutMs: number };
}

/** The most of a Makefile or package.json read for its targets. */
const MAX_TARGET_FILE_BYTES = 256 * 1024;

type ProposalGit = Pick<Git, 'fileAt' | 'folderAt'>;

/**
 * The `10db.json` text to propose on `commit`, read from that commit and never from the folder, so a
 * target only the folder has is never named; null when the commit has the file or names no target.
 */
async function proposalAt(git: ProposalGit, repo: string, commit: string): Promise<string | null> {
  const there = await git.fileAt(repo, commit, PROJECT_FILE_NAME, PROJECT_FILE_MAX_BYTES);
  if (there.kind !== 'missing') return null;
  const text = async (path: string): Promise<string | null> => {
    const file = await git.fileAt(repo, commit, path, MAX_TARGET_FILE_BYTES);
    return file.kind === 'file' ? file.text : null;
  };
  const packageText = await text('package.json');
  let packageJson: unknown;
  try {
    packageJson = packageText === null ? null : JSON.parse(packageText);
  } catch {
    packageJson = null;
  }
  const files: Pick<FolderFiles, 'makefile' | 'packageJson' | 'lockfiles'> = {
    makefile: await text('Makefile'),
    packageJson,
    // Every file at the root: the package manager is named by whichever lockfile is among them.
    lockfiles: (await git.folderAt(repo, commit, '')).files.map((file) => file.name),
  };
  return projectFileFor(conventionalCommands(files));
}

/** Each action a proposal can name, with the Settings command it wins over and that command's label. */
const REPLACED = [
  ['app', 'appStartCommand', 'App Start Command'],
  ['signIn', 'devLoginCommand', 'Dev Login Command'],
  ['teardown', 'copyTeardownCommand', 'Copy Teardown Command'],
] as const;

/**
 * The Settings commands the file's merge takes over from, by their labels: each one set to something
 * other than what the file names. Their text stays out of the pull request, which others may read.
 */
function replacedSettings(text: string, project: ProjectDto): string[] {
  const { actions } = parseProjectFile(text);
  const settings = project.repoFile?.settings ?? project;
  return REPLACED.filter(([role, key]) => {
    const named = actions[role]?.command;
    return named !== undefined && settings[key] !== null && settings[key] !== named;
  }).map(([, , label]) => label);
}

function proposalBody(text: string, replaced: readonly string[]): string {
  return [
    '10db found the commands this project already names for its app, its sign-in and its copies, and wrote them into `10db.json`.',
    '',
    'Once this merges, every copy 10db makes runs these, and Settings shows each one as coming from `10db.json`. Change a command here, in the repository, and every copy follows.',
    '',
    ...(replaced.length === 0
      ? []
      : [
          `Merging replaces what 10db's Settings holds today for: ${replaced.join(', ')}. Each differs from the command here, and the one here wins.`,
          '',
        ]),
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
      const repo = project.repoPath;
      const base = project.baseBranch;
      try {
        // A checkout that has never fetched origin's base has nothing to propose on, and often no origin
        // at all: asking for its push URL would raise a trust card for a push nobody asked for. It is
        // looked at again at the next sweep.
        const known = await deps.git.remoteTrackingCommit(repo, base);
        if (known === null) return;
        tried.add(project.id);
        if ((await deps.git.keptNote(repo, PROPOSED_REF)) !== null) return;
        const slug = githubRepoOf(await deps.git.pinnedPushUrl(repo));
        if (slug === null) return;
        // Most projects name none of the targets, so origin's base as last fetched is read before it is
        // fetched again.
        if ((await proposalAt(deps.git, repo, known)) === null) return;
        await deps.git.fetch(repo, base, call(signal, deps.limits.networkTimeoutMs));
        const parent = await deps.git.remoteTrackingCommit(repo, base);
        if (parent === null) return;
        const text = await proposalAt(deps.git, repo, parent);
        if (text === null) return;
        const ghCall = call(signal, deps.limits.networkTimeoutMs);
        // A pull request from the branch, open or closed, is a proposal already made: a checkout that lost
        // its note records it and never opens a second.
        const made = await deps.gh.prView({ repo: slug, ref: PROPOSAL_BRANCH }, ghCall);
        if (made !== null) {
          await deps.git.keepNote(repo, PROPOSED_REF, `${made.url}\n`);
          return;
        }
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
        writeFileSync(bodyFile, proposalBody(text, replacedSettings(text, project)), {
          flag: 'wx',
          mode: 0o600,
        });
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
