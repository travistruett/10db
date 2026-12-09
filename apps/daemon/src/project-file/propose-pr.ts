import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseProjectFile, type ProjectDto } from '@10db/contracts';
import type { Git, NetworkCall } from '../git';
import type { Gh } from '../github';

// The push and the pull request of a proposed `10db.json`: one branch on origin, one pull request from it.
// The first proposal (`daemon/project-file-proposal.ts`) and the builder's Commit (`onboarding/commit.ts`) both end here.

/** The branch on origin the proposal's pull request comes from. */
export const PROPOSAL_BRANCH = '10db/add-10db-json';

export const PROPOSAL_TITLE = 'chore: add 10db.json naming the app, sign-in and teardown';

export interface ProposePrDeps {
  readonly git: Pick<Git, 'pushCommitTo'>;
  readonly gh: Pick<Gh, 'prCreate' | 'prEditBody'>;
  /** Where the pull request's body is written while gh reads it. */
  readonly dataDir: string;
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
export function replacedSettings(text: string, project: ProjectDto): string[] {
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
 * Pushes commit `sha` to the proposal's branch and opens its pull request, or, with `existing`, rewrites the body
 * of the pull request already open from that branch. `expect` leases the branch (`Git.pushCommitTo`): left out,
 * the push replaces whatever the branch held; a GitNetworkError of kind rejected says it held something else.
 * Returns the pull request's address.
 */
export async function pushProposal(
  deps: ProposePrDeps,
  input: {
    readonly repo: string;
    readonly slug: string;
    readonly base: string;
    readonly sha: string;
    /** The file the commit holds, which the body shows. */
    readonly text: string;
    readonly project: ProjectDto;
    readonly expect?: string | null;
    readonly existing?: string | null;
    /** The branch already holds `sha`: only the pull request is made. */
    readonly alreadyPushed?: boolean;
    readonly push: NetworkCall;
    readonly gh: NetworkCall;
  },
): Promise<string> {
  if (input.alreadyPushed !== true)
    await deps.git.pushCommitTo(input.repo, input.sha, PROPOSAL_BRANCH, input.push, input.expect);
  const dir = join(deps.dataDir, 'project-file');
  mkdirSync(dir, { recursive: true });
  const bodyFile = join(dir, `pr-body-${randomUUID()}.md`);
  writeFileSync(bodyFile, proposalBody(input.text, replacedSettings(input.text, input.project)), {
    flag: 'wx',
    mode: 0o600,
  });
  try {
    if (input.existing !== undefined && input.existing !== null) {
      await deps.gh.prEditBody({ repo: input.slug, url: input.existing, bodyFile }, input.gh);
      return input.existing;
    }
    return await deps.gh.prCreate(
      {
        repo: input.slug,
        base: input.base,
        head: PROPOSAL_BRANCH,
        title: PROPOSAL_TITLE,
        bodyFile,
      },
      input.gh,
    );
  } finally {
    rmSync(bodyFile, { force: true });
  }
}
