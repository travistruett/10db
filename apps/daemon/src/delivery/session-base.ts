import { Delivery, errorText, type ProjectDto } from '@10db/contracts';
import { networkCall, type DeliveryContext } from './context';

// Where a session's work begins: the newest commit of the project's base branch on origin, and how far the
// builder's checkout is behind it.

/** How long the builder's choice of their own checkout waits for origin before it is answered without it. */
const BEHIND_FETCH_MS = 10_000;

type SessionBaseContext = Pick<DeliveryContext, 'git' | 'logger' | 'networkEnv' | 'limits'>;

/** The commit a session's new branch starts at, and that place in words that follow "from", with no last period. */
interface SessionBase {
  readonly start: string;
  readonly from: string;
}

const commits = (count: number): string => `${String(count)} commit${count === 1 ? '' : 's'}`;

/** Updates `origin/<base>`; false when origin can't be asked, which never stops a session. */
async function fetchBase(
  ctx: SessionBaseContext,
  project: ProjectDto,
  signal: AbortSignal,
): Promise<boolean> {
  try {
    await ctx.git.fetch(project.repoPath, project.baseBranch, networkCall(ctx, signal));
    return true;
  } catch (error) {
    ctx.logger.warn(
      { projectId: project.id, err: errorText(error) },
      'a session goes on without the newest base',
    );
    return false;
  }
}

/** The day a commit was made, for a base that may be old. */
async function dayOf(ctx: SessionBaseContext, repo: string, sha: string): Promise<string> {
  const at = await ctx.git.commitTimeOf(repo, sha);
  return at === null ? 'an unknown day' : at.slice(0, 10);
}

/**
 * Where a session's new branch starts: `origin/<base>`, just fetched. The checkout's own commit is the start only
 * where origin has nothing newer to give (a project that lands locally, or a base origin does not have), or where
 * the builder has commits on the base itself that origin lacks, which a branch from origin would leave out. With
 * origin out of reach it is the base as last fetched, and the words say how old that is.
 */
export async function sessionBase(
  ctx: SessionBaseContext,
  project: ProjectDto,
  signal: AbortSignal,
): Promise<SessionBase> {
  const { repoPath: main, baseBranch } = project;
  const head = await ctx.git.commitAt(main, 'HEAD');
  const branch = await ctx.git.currentBranch(main);
  const here: SessionBase = { start: head, from: branch ?? head.slice(0, 7) };
  if (project.delivery === Delivery.Local || (await ctx.git.remoteUrl(main, 'origin')) === null)
    return here;
  const fetched = await fetchBase(ctx, project, signal);
  const base = await ctx.git.remoteTrackingCommit(main, baseBranch);
  if (base === null) return here;
  const own = await ctx.git.countCommits(main, base, head);
  const stale = fetched
    ? ''
    : `. origin/${baseBranch} could not be fetched, and its newest commit here is from ${await dayOf(ctx, main, base)}`;
  if (branch === baseBranch && own > 0) {
    const behind = await ctx.git.countCommits(main, head, base);
    return {
      start: head,
      from: `${baseBranch} in your checkout, which has ${commits(own)} origin does not${behind === 0 ? '' : ` and is ${commits(behind)} behind it`}${stale}`,
    };
  }
  const left =
    own === 0
      ? ''
      : `, without the ${commits(own)} your checkout has on ${branch ?? 'a detached HEAD'}`;
  return { start: base, from: `origin/${baseBranch} (${base.slice(0, 7)})${left}${stale}` };
}

/**
 * How many commits the checkout is behind `origin/<base>`, fetched within a few seconds; 0 when it is up to date,
 * on another branch than the base, or the project lands locally.
 */
export async function checkoutBehindBase(
  ctx: SessionBaseContext,
  project: ProjectDto,
  signal: AbortSignal,
): Promise<number> {
  const { repoPath: main, baseBranch } = project;
  if (project.delivery === Delivery.Local) return 0;
  if ((await ctx.git.currentBranch(main)) !== baseBranch) return 0;
  if ((await ctx.git.remoteUrl(main, 'origin')) === null) return 0;
  // The limit covers the wait behind another fetch of the repository too, which the fetch's own signal does not.
  const limit = AbortSignal.any([signal, AbortSignal.timeout(BEHIND_FETCH_MS)]);
  await Promise.race([
    fetchBase(ctx, project, limit),
    new Promise<void>((resolve) => {
      limit.addEventListener(
        'abort',
        () => {
          resolve();
        },
        { once: true },
      );
    }),
  ]);
  const base = await ctx.git.remoteTrackingCommit(main, baseBranch);
  return base === null ? 0 : ctx.git.countCommits(main, 'HEAD', base);
}
