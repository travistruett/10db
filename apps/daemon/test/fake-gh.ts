import { readFileSync } from 'node:fs';
import type { LandingProtection, RequiredCheckJobDto } from '@10db/contracts';
import {
  failuresMidRun,
  GhError,
  lastCheckFinishedAt,
  PrMergeable,
  PrState,
  summariseChecks,
  type BaseCheckState,
  type BaseStatus,
  type CheckRollupEntry,
  type Gh,
  type JobLog,
  type MergeBlocked,
  type PullRequest,
  type PullRequestStatus,
  type RateReading,
  type RequiredChecks,
  type UpdateBranchResult,
  type WatchedPullRequest,
} from '../src/github';

const NO_REQUIRED: RequiredChecks = { state: 'none', failing: [], pending: [], cancelled: [] };

export type GhMethod =
  | 'authStatus'
  | 'authLogin'
  | 'noreplyEmail'
  | 'repoView'
  | 'repoAllowsAutoMerge'
  | 'prView'
  | 'prBody'
  | 'prBranches'
  | 'prStatus'
  | 'prRequiredChecks'
  | 'prInMergeQueue'
  | 'jobLog'
  | 'runFailedJobs'
  | 'rerunFailed'
  | 'jobHadNoRunner'
  | 'jobRefusedForBilling'
  | 'baseChecks'
  | 'baseRequiredContexts'
  | 'baseLandingRules'
  | 'prUpdateBranch'
  | 'prCreate'
  | 'prAutoMerge'
  | 'prDisableAutoMerge'
  | 'prMerge'
  | 'prReady'
  | 'closePullRequest'
  | 'prEditBase'
  | 'prEditBody';
export interface PrCreateCall {
  readonly repo: string;
  readonly base: string;
  readonly head: string;
  readonly title: string;
  /** Present only when the caller asked: a draft or not. */
  readonly draft?: boolean;
}

/** gh at the Gh interface: an in-memory GitHub with one repository. */
export class FakeGh implements Gh {
  auth: 'ok' | 'signed_out' | 'not_installed' = 'ok';
  repo = 'acme/widgets';
  /** Whether the repository allows auto-merge, as GitHub's setting does. */
  autoMergeAllowed = true;
  /**
   * True when the pull request's base has no required checks: GitHub refuses auto-merge on it as
   * "in clean status", and a direct merge is allowed.
   */
  noRequiredChecks = false;
  /** The pull requests auto-merge was turned on for, in order. */
  readonly autoMerged: string[] = [];
  /** The pull requests auto-merge was turned off for, in order. */
  readonly autoMergeOff: string[] = [];
  /** The pull requests merged directly, in order. */
  readonly merged: string[] = [];
  /** The pull requests closed without a merge, in order. */
  readonly closed: string[] = [];
  /** One error per method, thrown by its next call only. */
  readonly failNext = new Map<GhMethod, GhError>();
  /**
   * Status reads of these pull request urls fail with their error, call after call, until removed:
   * a pull request gh can't read while it reads the others.
   */
  readonly failRead = new Map<string, GhError>();
  /** Merge queue reads of these pull request urls fail with their error until removed. */
  readonly failQueueRead = new Map<string, GhError>();
  readonly calls: { readonly method: GhMethod; readonly args: unknown }[] = [];
  /** The Actions runs `rerunFailed` was asked to rerun, in order. */
  readonly reruns: string[] = [];
  /** One error per Actions run id, thrown by the next rerun of that run only. */
  readonly failRerunOf = new Map<string, GhError>();
  /** The Actions jobs GitHub cancelled because no hosted runner picked them up (no runner, no steps). */
  readonly noRunnerJobs = new Set<string>();
  /** The Actions jobs GitHub would not start over billing. */
  readonly billingRefusedJobs = new Set<string>();
  /** The merge commit of a merged pull request, by its URL; a stand-in that is no commit otherwise. */
  readonly mergeShas = new Map<string, string>();
  /** The checks not green on the base branch, as `baseChecks` reads them. */
  readonly baseNotGreen = new Map<string, BaseCheckState>();
  /** The Actions job that failed each check on the base, by check name; a check not set has none. */
  readonly baseFailedJobs = new Map<string, { readonly runId: string; readonly jobId: string }>();
  /** The status check contexts the base requires, as `baseRequiredContexts` reads them. */
  readonly baseRequired = new Set<string>();
  /** How the base lands pull requests, as `baseLandingRules` reads it. */
  landingProtection: LandingProtection = 'none';
  /** The commits each pull request's base has that its head lacks, by URL, as the shared query reads them. */
  readonly behindBy = new Map<string, number>();
  /** What `prUpdateBranch` answers; its default takes the update. */
  updateAnswer: UpdateBranchResult = { kind: 'accepted' };
  /** The update-branch requests made, in order. */
  readonly updates: {
    readonly repo: string;
    readonly number: number;
    readonly expectedHeadSha: string;
  }[] = [];
  /** The failed jobs of each Actions run, by run id, as `runFailedJobs` reads them; a run not set has none. */
  readonly runJobs = new Map<string, readonly RequiredCheckJobDto[]>();
  private readonly required = new Map<string, RequiredChecks>();
  private readonly jobLogs = new Map<string, JobLog>();
  private readonly byRef = new Map<
    string,
    {
      pr: { url: string; state: PrState };
      head: string;
      isDraft: boolean;
      baseRef: string | null;
      headSha: string | null;
      mergeBlocked: MergeBlocked | null;
      blockedOnChecks: boolean;
      reviewPending: boolean;
      mergeClean: boolean;
      autoMergeOn: boolean | null;
      inMergeQueue: boolean;
      mergeable: PrMergeable;
      body: string;
      create: PrCreateCall | null;
      rollup: readonly CheckRollupEntry[];
    }
  >();
  private next = 1;

  /** `fails` is this call's own failure, after gh's: a signed-out gh fails every call the same way. */
  private call<T>(method: GhMethod, args: unknown, answer: () => T, fails?: GhError): Promise<T> {
    this.calls.push({ method, args });
    const queued = this.failNext.get(method);
    if (queued) {
      this.failNext.delete(method);
      return Promise.reject(queued);
    }
    if (this.auth === 'not_installed')
      return Promise.reject(new GhError('not_installed', 'gh is not installed'));
    if (this.auth === 'signed_out')
      return Promise.reject(new GhError('signed_out', 'gh is not signed in'));
    if (fails) return Promise.reject(fails);
    return Promise.resolve(answer());
  }

  // Each method omits the GhCall it ignores; a shorter parameter list still implements Gh.
  authStatus(): Promise<void> {
    return this.call('authStatus', {}, () => undefined);
  }

  authLogin(): Promise<string | null> {
    if (this.auth === 'signed_out') {
      this.calls.push({ method: 'authLogin', args: {} });
      return Promise.resolve(null);
    }
    return this.call('authLogin', {}, () => 'octocat');
  }

  noreplyEmail(): Promise<string> {
    return this.call('noreplyEmail', {}, () => '583231+octocat@users.noreply.github.com');
  }

  repoView(): Promise<string> {
    return this.call('repoView', {}, () => this.repo);
  }

  prView(input: { readonly repo: string; readonly ref: string }): Promise<PullRequest | null> {
    return this.call('prView', input, () => {
      const found = this.byRef.get(input.ref);
      return found ? { ...found.pr, isDraft: found.isDraft, baseRef: found.baseRef } : null;
    });
  }

  prBody(input: { readonly repo: string; readonly ref: string }): Promise<string | null> {
    return this.call('prBody', input, () => this.byRef.get(input.ref)?.body ?? null);
  }

  prBranches(input: {
    readonly repo: string;
    readonly ref: string;
  }): Promise<{ readonly head: string; readonly base: string } | null> {
    return this.call('prBranches', input, () => {
      const found = this.byRef.get(input.ref);
      return found ? { head: found.head, base: found.baseRef ?? 'main' } : null;
    });
  }

  prStatus(input: {
    readonly repo: string;
    readonly ref: string;
  }): Promise<PullRequestStatus | null> {
    return this.call(
      'prStatus',
      input,
      () => {
        const found = this.byRef.get(input.ref);
        return found
          ? {
              ...found.pr,
              isDraft: found.isDraft,
              baseRef: found.baseRef,
              headSha: found.headSha,
              mergeBlocked: found.mergeBlocked,
              blockedOnChecks: found.blockedOnChecks,
              reviewPending: found.reviewPending,
              mergeClean: found.mergeClean,
              autoMergeOn: found.autoMergeOn,
              checksFinishedAt: lastCheckFinishedAt(found.rollup),
              mergedAt: found.pr.state === 'MERGED' ? '2026-01-01T00:00:00Z' : null,
              mergeSha:
                found.pr.state === 'MERGED'
                  ? (this.mergeShas.get(input.ref) ?? `merge-${found.headSha ?? 'none'}`)
                  : null,
              mergeable: found.mergeable,
              ...summariseChecks(found.rollup),
              midRun: failuresMidRun(found.rollup, found.pr.url),
            }
          : null;
      },
      this.failRead.get(input.ref),
    );
  }

  baseLandingRules(input: {
    readonly repo: string;
    readonly branch: string;
  }): Promise<LandingProtection> {
    return this.call('baseLandingRules', input, () => this.landingProtection);
  }

  prUpdateBranch(input: {
    readonly repo: string;
    readonly number: number;
    readonly expectedHeadSha: string;
  }): Promise<UpdateBranchResult> {
    return this.call('prUpdateBranch', input, () => {
      this.updates.push(input);
      return this.updateAnswer;
    });
  }

  prRequiredChecks(input: {
    readonly repo: string;
    readonly url: string;
  }): Promise<RequiredChecks> {
    return this.call('prRequiredChecks', input, () => this.required.get(input.url) ?? NO_REQUIRED);
  }

  prInMergeQueue(input: { readonly repo: string; readonly url: string }): Promise<boolean> {
    return this.call(
      'prInMergeQueue',
      input,
      () => this.byRef.get(input.url)?.inMergeQueue ?? false,
      this.failQueueRead.get(input.url),
    );
  }

  /** The shared query answers what the single reads would, and fails as they do. */
  async watchPullRequests(input: {
    readonly repo: string;
    readonly urls: readonly string[];
    readonly compares?: ReadonlyMap<string, unknown>;
  }): Promise<ReadonlyMap<string, WatchedPullRequest>> {
    const unread = <T>(read: Promise<T>): Promise<T | null> =>
      read.catch((error: unknown) => {
        if (error instanceof GhError && error.kind === 'failed') return null;
        throw error;
      });
    const found = new Map<string, WatchedPullRequest>();
    for (const url of input.urls) {
      try {
        const status = await this.prStatus({ repo: input.repo, ref: url });
        const open = status?.state === PrState.Open;
        const one = { repo: input.repo, url };
        found.set(url, {
          status,
          required:
            open || status?.state === PrState.Merged
              ? await unread(this.prRequiredChecks(one))
              : null,
          queued: open ? await unread(this.prInMergeQueue(one)) : null,
          behindBy: open ? (this.behindBy.get(url) ?? null) : null,
        });
      } catch (error) {
        if (!(error instanceof GhError) || error.kind !== 'failed') throw error;
        found.set(url, { error });
      }
    }
    return found;
  }

  /** No limits to report, as a host with rate limiting off. */
  rateLimits(): Promise<readonly RateReading[]> {
    return Promise.resolve([]);
  }

  jobLog(input: { readonly repo: string; readonly jobId: string }): Promise<JobLog> {
    return this.call(
      'jobLog',
      input,
      () => this.jobLogs.get(input.jobId) ?? ({ kind: 'not_yet' } as const),
    );
  }

  runFailedJobs(input: {
    readonly repo: string;
    readonly runId: string;
  }): Promise<RequiredCheckJobDto[]> {
    return this.call('runFailedJobs', input, () => [...(this.runJobs.get(input.runId) ?? [])]);
  }

  baseRequiredContexts(input: {
    readonly repo: string;
    readonly branch: string;
  }): Promise<ReadonlySet<string>> {
    return this.call('baseRequiredContexts', input, () => new Set(this.baseRequired));
  }

  jobHadNoRunner(input: { readonly repo: string; readonly jobId: string }): Promise<boolean> {
    return this.call('jobHadNoRunner', input, () => this.noRunnerJobs.has(input.jobId));
  }

  jobRefusedForBilling(input: { readonly repo: string; readonly jobId: string }): Promise<boolean> {
    return this.call('jobRefusedForBilling', input, () => this.billingRefusedJobs.has(input.jobId));
  }

  baseChecks(input: { readonly repo: string; readonly branch: string }): Promise<BaseStatus> {
    return this.call('baseChecks', input, () => ({
      checks: new Map(this.baseNotGreen),
      failedJobs: new Map(this.baseFailedJobs),
    }));
  }

  rerunFailed(input: { readonly repo: string; readonly runId: string }): Promise<void> {
    const refused = this.failRerunOf.get(input.runId);
    if (refused) {
      this.failRerunOf.delete(input.runId);
      this.calls.push({ method: 'rerunFailed', args: input });
      return Promise.reject(refused);
    }
    return this.call('rerunFailed', input, () => {
      this.reruns.push(input.runId);
    });
  }

  prCreate(input: {
    readonly repo: string;
    readonly base: string;
    readonly head: string;
    readonly title: string;
    readonly bodyFile: string;
    readonly draft?: boolean;
  }): Promise<string> {
    return this.call('prCreate', input, () => {
      const create: PrCreateCall = {
        repo: input.repo,
        base: input.base,
        head: input.head,
        title: input.title,
        ...(input.draft === undefined ? {} : { draft: input.draft }),
      };
      return this.add(input.head, PrState.Open, readFileSync(input.bodyFile, 'utf8'), create);
    });
  }

  prReady(input: { readonly repo: string; readonly url: string }): Promise<void> {
    return this.call('prReady', input, () => {
      this.found(input.url).isDraft = false;
    });
  }

  closePullRequest(input: { readonly repo: string; readonly url: string }): Promise<void> {
    return this.call('closePullRequest', input, () => {
      const found = this.byRef.get(input.url);
      if (!found) throw new Error(`no PR ${input.url}`);
      found.pr.state = PrState.Closed;
      this.closed.push(input.url);
    });
  }

  prEditBase(input: {
    readonly repo: string;
    readonly url: string;
    readonly base: string;
  }): Promise<void> {
    return this.call('prEditBase', input, () => {
      this.found(input.url).baseRef = input.base;
    });
  }

  prEditBody(input: {
    readonly repo: string;
    readonly url: string;
    readonly bodyFile: string;
  }): Promise<void> {
    return this.call('prEditBody', input, () => {
      this.found(input.url).body = readFileSync(input.bodyFile, 'utf8');
    });
  }

  repoAllowsAutoMerge(): Promise<boolean> {
    return this.call('repoAllowsAutoMerge', {}, () => this.autoMergeAllowed);
  }

  prAutoMerge(input: { readonly repo: string; readonly url: string }): Promise<void> {
    return this.call(
      'prAutoMerge',
      input,
      () => {
        this.autoMerged.push(input.url);
      },
      this.noRequiredChecks
        ? new GhError(
            'failed',
            'gh pr merge failed (exit 1): GraphQL: Pull request Pull request is in clean status (enablePullRequestAutoMerge)',
          )
        : undefined,
    );
  }

  prDisableAutoMerge(input: { readonly repo: string; readonly url: string }): Promise<void> {
    return this.call('prDisableAutoMerge', input, () => {
      this.autoMergeOff.push(input.url);
    });
  }

  prMerge(input: {
    readonly repo: string;
    readonly url: string;
    readonly headSha: string;
  }): Promise<void> {
    return this.call('prMerge', input, () => {
      const found = this.byRef.get(input.url);
      if (!found) throw new Error(`no PR ${input.url}`);
      // As GitHub does for a merge pinned with --match-head-commit.
      if (found.headSha !== null && found.headSha !== input.headSha)
        throw new GhError(
          'failed',
          'gh pr merge failed (exit 1): GraphQL: Head branch was modified. Review and try the merge again. (mergePullRequest)',
        );
      found.pr.state = PrState.Merged;
      this.merged.push(input.url);
    });
  }

  /** A PR that exists already, as if opened by an earlier run or by hand; its base is unread unless named. */
  openPr(branch: string, state: PrState = PrState.Open, base: string | null = null): string {
    const url = this.add(branch, state, '', null);
    this.found(url).baseRef = base;
    return url;
  }

  /** Whether the PR is a draft from now on, as if someone changed it on GitHub. */
  setDraft(url: string, draft: boolean): void {
    this.found(url).isDraft = draft;
  }

  setState(url: string, state: PrState): void {
    const found = this.byRef.get(url);
    if (!found) throw new Error(`no PR ${url}`);
    found.pr.state = state;
  }

  /** The commit the PR's branch is at on GitHub from now on; a new PR has none. */
  setHead(url: string, sha: string | null): void {
    const found = this.byRef.get(url);
    if (!found) throw new Error(`no PR ${url}`);
    found.headSha = sha;
  }

  /** Why GitHub will not merge the PR as it is from now on; a new PR has no reason. */
  setMergeBlocked(url: string, blocked: MergeBlocked | null): void {
    const found = this.byRef.get(url);
    if (!found) throw new Error(`no PR ${url}`);
    found.mergeBlocked = blocked;
  }

  /** Whether GitHub says the PR waits on a required check (BLOCKED, not for a review) from now on; a new PR does not. */
  setBlockedOnChecks(url: string, blocked: boolean): void {
    const found = this.byRef.get(url);
    if (!found) throw new Error(`no PR ${url}`);
    found.blockedOnChecks = blocked;
  }

  /** Whether GitHub reports the PR's merge state as CLEAN from now on; a new PR is not. */
  setMergeClean(url: string, clean: boolean): void {
    this.found(url).mergeClean = clean;
  }

  /** Whether GitHub has auto-merge on for the PR from now on; a new PR has it off. */
  setAutoMergeOn(url: string, on: boolean): void {
    this.found(url).autoMergeOn = on;
  }

  /** Whether the PR waits in its base's merge queue from now on; a new PR does not. */
  setInMergeQueue(url: string, inQueue: boolean): void {
    const found = this.byRef.get(url);
    if (!found) throw new Error(`no PR ${url}`);
    found.inMergeQueue = inQueue;
  }

  /** The required checks `prRequiredChecks` reports for the PR from now on; a new PR has none. */
  setRequiredChecks(url: string, checks: RequiredChecks): void {
    this.required.set(url, checks);
  }

  /** The log `jobLog` returns for the job from now on; until then the run is still in progress. */
  setJobLog(jobId: string, log: JobLog): void {
    this.jobLogs.set(jobId, log);
  }

  /** Whether GitHub says the PR merges cleanly from now on; a new PR does. */
  setMergeable(url: string, mergeable: PrMergeable): void {
    const found = this.byRef.get(url);
    if (!found) throw new Error(`no PR ${url}`);
    found.mergeable = mergeable;
  }

  /** The checks the PR's rollup shows from now on; a new PR has none. */
  setChecks(url: string, rollup: readonly CheckRollupEntry[]): void {
    const found = this.byRef.get(url);
    if (!found) throw new Error(`no PR ${url}`);
    found.rollup = rollup;
  }

  prCreates(): PrCreateCall[] {
    return [...new Set(this.byRef.values())].flatMap((e) => (e.create ? [e.create] : []));
  }

  body(url: string): string {
    return this.byRef.get(url)?.body ?? '';
  }

  private found(url: string) {
    const found = this.byRef.get(url);
    if (!found) throw new Error(`no PR ${url}`);
    return found;
  }

  private add(branch: string, state: PrState, body: string, create: PrCreateCall | null): string {
    const url = `https://github.com/${this.repo}/pull/${String(this.next++)}`;
    const entry = {
      pr: { url, state },
      head: branch,
      isDraft: create?.draft ?? false,
      baseRef: create?.base ?? null,
      headSha: null,
      mergeBlocked: null,
      blockedOnChecks: false,
      reviewPending: false,
      mergeClean: false,
      autoMergeOn: false,
      inMergeQueue: false,
      mergeable: PrMergeable.Mergeable,
      body,
      create,
      rollup: [],
    };
    this.byRef.set(branch, entry);
    this.byRef.set(url, entry);
    return url;
  }
}
