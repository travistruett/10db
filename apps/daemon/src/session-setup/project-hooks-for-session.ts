import { hookWithoutKeys, Provider, type ProjectId } from '@10db/contracts';
import type { DbReader } from '@10db/db';
import { requestHookApproval, type InboxService } from '../inbox';
import { acknowledgedHooks, hookApprovals, keptOffHooks } from '../permissions';
import { hooksSettings, readProjectHooks, type HookGroupSetting } from '../sessions';
import type { LeftOut } from './left-out';

/** The repo hooks one session runs, and what it leaves out. */
export interface ProjectHooksForSession {
  /** The `hooks` setting of the approved hooks; null when none is approved. */
  readonly hooks: Record<string, HookGroupSetting[]> | null;
  readonly leftOut: readonly LeftOut[];
}

const WAITING = 'waiting for your approval in the chat or Inbox';
const KEPT_OFF = 'kept off until it changes (Settings › Trust)';
const CODEX_LACKS = "Codex sessions don't run them yet";
/** Where a hook runs and the start of it, with no key: a session reads this line. `shown` is JSON already; the event and matcher are quoted to stay on one line. */
const what = (event: string, matcher: string, shown: string): string =>
  `the repo's ${JSON.stringify(event)}${matcher === '' ? '' : ` (${JSON.stringify(matcher)})`} hook ${hookWithoutKeys(shown).slice(0, 80)}`;

/**
 * The repo hooks a sandboxed session starts with: the ones the builder approved by hash, read from the
 * session's own checkout. Every other hook is left out, and the session never waits. A hook that waits for
 * approval raises or rewrites the project's hook card; so does one on an event 10db's guard owns, which no
 * answer can run, until the builder has been told of that exact hook. A hook the builder kept off is left
 * out and raises nothing, even if it is approved too, until it changes. A Codex session reads no Claude hooks
 * and says so.
 */
export function projectHooksForSession(args: {
  readonly db: DbReader;
  readonly inbox: InboxService;
  readonly projectId: ProjectId;
  /** The session's own checkout: a lane's worktree, or the project's checkout for a chat. */
  readonly checkout: string;
  readonly harness: Provider;
  readonly onInvalid?: (stored: unknown) => void;
}): ProjectHooksForSession {
  const read = readProjectHooks(args.checkout);
  if (read.problem !== null)
    return { hooks: null, leftOut: [{ what: "the repo's hooks", why: read.problem }] };
  if (read.hooks.length === 0) return { hooks: null, leftOut: [] };
  switch (args.harness) {
    case Provider.Codex:
      return {
        hooks: null,
        leftOut: [{ what: "the project's hooks in .claude/settings.json", why: CODEX_LACKS }],
      };
    case Provider.Claude:
      break;
  }
  const approvals = hookApprovals(args.db, args.projectId, args.onInvalid);
  const refusals = keptOffHooks(args.db, args.projectId, args.onInvalid);
  const owned = read.hooks.filter((h) => h.review.owned);
  // A refusal wins over an approval, so a hook in both never runs.
  const keptOff = read.hooks.filter((h) => !h.review.owned && refusals.has(h.review.hash));
  const runnable = read.hooks.filter((h) => !h.review.owned && !refusals.has(h.review.hash));
  const approved = runnable.filter((h) => approvals.has(h.review.hash));
  const pending = runnable.filter((h) => !approvals.has(h.review.hash));
  const told = acknowledgedHooks(args.db, args.projectId, args.onInvalid);
  // The card lists every hook that can't run, so one the builder hasn't seen raises it with nothing waiting.
  if (pending.length > 0 || owned.some((h) => !told.has(h.review.hash)))
    requestHookApproval(
      args.inbox,
      args.projectId,
      pending.map((h) => h.review),
      owned.map((h) => h.review),
    );
  const leftOut: LeftOut[] = [
    ...pending.map(({ review }) => ({
      what: what(review.event, review.matcher, review.shown),
      why: WAITING,
    })),
    ...keptOff.map(({ review }) => ({
      what: what(review.event, review.matcher, review.shown),
      why: KEPT_OFF,
    })),
    ...owned.map(({ review }) => ({
      what: what(review.event, review.matcher, review.shown),
      why: `10db's guard owns ${review.event}`,
    })),
  ];
  return { hooks: approved.length > 0 ? hooksSettings(approved) : null, leftOut };
}
