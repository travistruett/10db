import { ClaimKind, WHOLE_PROJECT_PAGE, type ProjectDto, type WorkstreamId } from '@10db/contracts';
import { classifyPath, holdsOwner, isEnvTemplateName } from '../guard';
import { guardrailOf } from '../guardrails';
import { isGitHousekeeping, isInsideClaudeCodeBookkeeping, nestedGitHousekeepingAt } from '../git';
import { foldCase, GitDirPart, gitDirPart } from './git-dir-part';

/** More strays than this in one batch become a single card. */
export const STRAY_BULK_THRESHOLD = 50;

/**
 * Paths a session can use to change what runs or what is visible, so a write to one is flagged even when
 * git ignores it or never reports it: agent and tool config, secrets (`.env` and `.env.*` but a template,
 * `isEnvSecretName`), and the parts of every git directory that hold hooks, local rules and config
 * (`gitDirPart`: a rule can hide later writes; config can name programs git runs). Compared case folded, as
 * APFS compares names.
 */
const SENSITIVE_DIRECTORIES = ['.claude', '.codex'] as const;
const SENSITIVE_FILES = ['.mcp.json'] as const;
const SENSITIVE_BASENAME = /^\.env(\..+)?$/;

const basename = (rel: string): string => rel.slice(rel.lastIndexOf('/') + 1);

/**
 * Whether a case-folded file name is a `.env` file that may hold secrets: `.env` or `.env.*`, but not a
 * template (`isEnvTemplateName`), which holds placeholders and is committed to be shared.
 */
export function isEnvSecretName(name: string): boolean {
  return SENSITIVE_BASENAME.test(name) && !isEnvTemplateName(name);
}

/**
 * A sensitive directory itself counts: moving one into place arrives as a single event for its own path.
 * A path inside Claude Code's own bookkeeping doesn't (`claude-code-bookkeeping.ts`); it is judged like any
 * other path, so it is dropped while git ignores it and checked against the claims when git reports it. The
 * bookkeeping directory's own path stays sensitive here, since text can't tell a link or a file there from the
 * directory; the watcher exempts it after looking.
 */
export function isSensitivePath(rel: string): boolean {
  if (isInsideClaudeCodeBookkeeping(rel)) return false;
  const part = gitDirPart(rel);
  if (part === GitDirPart.Config || part === GitDirPart.Hooks) return true;
  // Git's own upkeep in an `info` directory (`.git/info/refs`, a submodule's `objects/info/packs`) is carved
  // out of the git directory test only, as its exact case-sensitive path, so the `.env*` test still applies.
  if (part === GitDirPart.Info && !isGitHousekeeping(rel) && nestedGitHousekeepingAt(rel) === null)
    return true;
  const folded = foldCase(rel);
  if (SENSITIVE_DIRECTORIES.some((dir) => folded === dir || folded.startsWith(`${dir}/`)))
    return true;
  if (SENSITIVE_FILES.some((file) => file === folded)) return true;
  return isEnvSecretName(basename(folded));
}

const GUARDRAIL_BASENAME = /^(agents\.md|claude\.md|lefthook\.ya?ml|\.lefthook\.ya?ml)$/;

/**
 * Paths the builder alone owns, whose change is the builder's to keep or revert (the git guard, hooks, agent
 * instructions and rules, CI workflows, secrets): the guardrail list (`guardrails/paths.ts`), the sensitive
 * paths above, plus the agent instructions and lefthook's config of any folder. A write outside every claim to
 * one of these is a card; to any other path it is a notice in Activity. Compared case folded, so a case
 * variant is a card too.
 */
export function isGuardrailPath(rel: string): boolean {
  const folded = foldCase(rel);
  if (guardrailOf(folded) !== null) return true;
  if (isSensitivePath(rel)) return true;
  return GUARDRAIL_BASENAME.test(basename(folded));
}

/** The file lefthook keeps in `.git/info` to decide whether to reinstall its hooks. */
export const LEFTHOOK_CHECKSUM_PATH = '.git/info/lefthook.checksum';
/** What lefthook writes there: a hash and a timestamp, nothing that runs or hides anything. */
const LEFTHOOK_CHECKSUM_CONTENT = /^[0-9a-f]{32} \d+\s*$/;

/** Whether a write to `rel` holding `content` is lefthook's checksum bookkeeping, which raises no card. */
export function isLefthookChecksum(rel: string, content: string): boolean {
  return rel === LEFTHOOK_CHECKSUM_PATH && LEFTHOOK_CHECKSUM_CONTENT.test(content);
}

/**
 * What git itself writes for `worktree add`, `push -u` and `branch --set-upstream-to`, as `git config --list`
 * prints keys (section and key lowercase): a branch's `merge`, its `remote` when the value names a remote the
 * config already defines (a URL or path there is a program-reachable target, so it is carded), and
 * `worktree.guessremote`. Every other key, `extensions.worktreeconfig` and the rest of `branch.<name>.*`
 * included, is a change.
 */
function isGitBookkeepingKey(name: string, after: ReadonlyMap<string, readonly string[]>): boolean {
  if (name === 'worktree.guessremote') return true;
  if (/^branch\..+\.merge$/.test(name)) return true;
  if (!/^branch\..+\.remote$/.test(name)) return false;
  return (after.get(name) ?? []).every((remote) => after.has(`remote.${remote}.url`));
}

/** The keys whose values differ between two parsed configs, git's own bookkeeping keys left out. */
export function changedConfigKeys(
  before: ReadonlyMap<string, readonly string[]>,
  after: ReadonlyMap<string, readonly string[]>,
): string[] {
  const same = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean =>
    a?.length === b?.length && (a ?? []).every((value, i) => value === b?.[i]);
  return [...new Set([...before.keys(), ...after.keys()])].filter(
    (name) => !same(before.get(name), after.get(name)) && !isGitBookkeepingKey(name, after),
  );
}

/**
 * A config file whose keys are diffed rather than carded whole: the repository's, a linked worktree's or a
 * submodule's `config` or `config.worktree`. Only `.git/config` has a baseline read up front; the rest are
 * diffed against an empty one.
 */
export function isConfigFile(rel: string): boolean {
  return gitDirPart(rel) === GitDirPart.Config;
}

/** Churn that is never the agent's work: git's own bookkeeping at the repo root, and Finder droppings. */
export function isAlwaysIgnored(rel: string): boolean {
  if (basename(rel) === '.DS_Store') return true;
  const folded = foldCase(rel);
  const inGitDir = folded === '.git' || folded.startsWith('.git/');
  return inGitDir && !isSensitivePath(rel);
}

/** `scope` is the project's id in a shared checkout and the batch's id in a worktree. */
export function strayFoldKey(scope: string, rel: string): string {
  return `stray-write:${scope}:${rel}`;
}

export function bulkFoldKey(scope: string): string {
  return `stray-write:${scope}:bulk`;
}

export function foreignBulkFoldKey(scope: string): string {
  return `stray-write:${scope}:bulk-foreign`;
}

/** The key of the Activity notice for a write inside another task's claim, on a path that asks nothing. */
export function foreignNoticeKey(scope: string, rel: string): string {
  return `foreign-claim-write:${scope}:${rel}`;
}

export function foreignNoticeBulkKey(scope: string): string {
  return `foreign-claim-write:${scope}:bulk`;
}

type HeldClaims = readonly { readonly kind: ClaimKind; readonly name: string }[];

/** Whether the held claims cover the path: they hold what owns it (`owningClaim`). */
function isClaimed(
  rel: string,
  project: Pick<ProjectDto, 'areas' | 'hazards'>,
  held: HeldClaims,
): boolean {
  const hit = classifyPath(rel, project.areas, project.hazards);
  // The whole-project page covers every file but a hazard's, which is covered only by its hazard claim.
  if (hit.areas.includes(WHOLE_PROJECT_PAGE.name) && hit.hazards.length > 0)
    return hit.hazards.every((h) => held.some((c) => c.kind === ClaimKind.Hazard && c.name === h));
  return holdsOwner(rel, project, held);
}

/**
 * Whether any held claim names one of the path's areas or hazards. A pass's pages are judged this way:
 * a page covers every file its area matches, not only the files that area owns.
 */
function isInAnyClaim(
  rel: string,
  project: Pick<ProjectDto, 'areas' | 'hazards'>,
  held: HeldClaims,
): boolean {
  const hit = classifyPath(rel, project.areas, project.hazards);
  const holds = (kind: ClaimKind, name: string): boolean =>
    held.some((c) => c.kind === kind && c.name === name);
  if (hit.areas.includes(WHOLE_PROJECT_PAGE.name) && hit.hazards.length > 0)
    return hit.hazards.every((h) => holds(ClaimKind.Hazard, h));
  return (
    hit.areas.some((a) => holds(ClaimKind.Area, a)) ||
    hit.hazards.some((h) => holds(ClaimKind.Hazard, h))
  );
}

/** Paths no held claim names: none of their areas or hazards is held. */
export function findStrays(
  paths: readonly string[],
  project: Pick<ProjectDto, 'areas' | 'hazards'>,
  claims: HeldClaims,
): string[] {
  // Which card a write raises reads any claim the path falls in, as `findForeignClaimWrites` does: a
  // hazard file inside a held area is inside that claim for the builder, though only the hazard owns it.
  return paths.filter((rel) => !isInAnyClaim(rel, project, claims));
}

/** Paths whose owning claim is held (`owningClaim`): what a run owns, not which card a write raises. */
export function findClaimed(
  paths: readonly string[],
  project: Pick<ProjectDto, 'areas' | 'hazards'>,
  claims: HeldClaims,
): string[] {
  return paths.filter((rel) => isClaimed(rel, project, claims));
}

/** Paths any of a pass's held claims names: the pass's own page rule, not the one-owner partition. */
export function findInAnyClaim(
  paths: readonly string[],
  project: Pick<ProjectDto, 'areas' | 'hazards'>,
  claims: HeldClaims,
): string[] {
  return paths.filter((rel) => isInAnyClaim(rel, project, claims));
}

/** A span in which a run's session was open, `from` to `until` in epoch milliseconds, both ends included. */
export interface SessionWindow {
  readonly from: number;
  readonly until: number;
}

/**
 * Paths last written while one of the windows was open: a run that paused on a wait (a claim, a hazard or a
 * lane) gave its claims up but still owns the uncommitted files it wrote during its sessions, whatever
 * claims it held then. `modifiedAt` gives a path's last write time; a path it has none for (deleted) can't
 * be dated and is not counted. A write between or after the sessions is no run's, so it stays a stray.
 */
export function findWrittenDuring(
  paths: readonly string[],
  windows: readonly SessionWindow[],
  modifiedAt: (path: string) => number | null,
): string[] {
  return paths.filter((rel) => {
    const at = modifiedAt(rel);
    return at !== null && windows.some((w) => w.from <= at && at <= w.until);
  });
}

export interface ClaimHolder {
  readonly id: WorkstreamId;
  readonly running: boolean;
  readonly claims: readonly { readonly kind: ClaimKind; readonly name: string }[];
}

/**
 * Paths inside a claim, none of whose holders wrote it: a session wrote into a claim that isn't its own.
 * A path inside the claim of a workstream that was running when it was written is that workstream's work,
 * even if it has stopped running since. `writtenBy` names the lanes running at a path's write; a path it
 * has no answer for is judged by the holders running now.
 */
export function findForeignClaimWrites(
  paths: readonly string[],
  project: Pick<ProjectDto, 'areas' | 'hazards'>,
  holders: readonly ClaimHolder[],
  writtenBy: (path: string) => ReadonlySet<WorkstreamId> | undefined = () => undefined,
): { path: string; holders: WorkstreamId[] }[] {
  const found: { path: string; holders: WorkstreamId[] }[] = [];
  for (const path of paths) {
    const hit = classifyPath(path, project.areas, project.hazards);
    const covering = holders.filter((holder) =>
      holder.claims.some(
        (c) =>
          c.kind !== ClaimKind.Folder &&
          (c.kind === ClaimKind.Area ? hit.areas : hit.hazards).includes(c.name),
      ),
    );
    const writers = writtenBy(path);
    const own = (holder: ClaimHolder): boolean =>
      writers === undefined ? holder.running : writers.has(holder.id);
    if (covering.length > 0 && !covering.some(own)) {
      found.push({ path, holders: covering.map((holder) => holder.id) });
    }
  }
  return found;
}
