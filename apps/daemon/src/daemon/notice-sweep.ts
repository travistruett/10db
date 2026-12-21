import { CardType, isEarlierCardTitle } from '@10db/contracts';
import { listOpenFlagRows, type DbReader, type OpenFlagRow } from '@10db/db';
import { CardTier, FOREIGN_CLAIM_TITLE, type InboxService } from '../inbox';
import { isGuardrailPath, isSensitivePath } from '../watcher';

/** The reason a swept card carries in its resolution. */
export const NOTICE_SWEEP_REASON = 'This kind of card is a notice now; it is in Activity.';

const startsWith = (prefix: string) => (card: OpenFlagRow) =>
  card.foldKey?.startsWith(prefix) === true;
const noKeyTitled = (title: RegExp | string) => (card: OpenFlagRow) =>
  card.foldKey === null &&
  (typeof title === 'string' ? card.title === title : title.test(card.title));

/**
 * Every kind of card that became a notice, with what its open cards looked like when they were
 * cards. A fold key prefix alone is not enough where the same prefix also names an ask, so those
 * add the title, body or option count that tells them apart. The prefixes are the raisers' own
 * fold keys: `delivery/cards.ts`, `pass/*.ts`, `inbox/` and `mcp/` for the rest.
 */
const NOTICE_TYPES: readonly {
  readonly name: string;
  readonly matches: (card: OpenFlagRow) => boolean;
  /** Where the matter shows now, when the generic line would not say. */
  readonly reason?: string;
}[] = [
  { name: 'branch-deleted', matches: startsWith('branch-deleted:') },
  {
    name: 'orphan-not-removed',
    matches: (c: OpenFlagRow) =>
      startsWith('worktree-remove-failed:')(c) && c.title.startsWith('10db removed nothing at '),
  },
  {
    name: 'tasks-moved',
    matches: noKeyTitled(/^\d+ tasks? moved off .+, which no longer exists$/),
  },
  {
    name: 'regenerate-failed',
    matches: (c: OpenFlagRow) =>
      startsWith('base-regenerate:')(c) &&
      c.title.includes(": 10db couldn't regenerate files after merging "),
  },
  { name: 'pass-follow-on', matches: startsWith('pass-follow-on:') },
  { name: 'pass-gate', matches: startsWith('pass-gate:') },
  { name: 'pass-branch-moved', matches: startsWith('pass-branch-moved:') },
  {
    name: 'pass-abandoned',
    matches: (c: OpenFlagRow) => startsWith('pass-abandon:')(c) && c.optionCount === 0,
  },
  {
    name: 'model-retried',
    matches: (c: OpenFlagRow) =>
      startsWith('model-refused:')(c) && /, and is running the step on [^ ]+\.$/.test(c.body),
  },
  { name: 'left-changes', matches: noKeyTitled(/^The .+ step left changes in its claims$/) },
  { name: 'no-handoff', matches: noKeyTitled('Session ended without the requested handoff') },
  { name: 'resized', matches: startsWith('resize:') },
  { name: 'pass-did-not-open', matches: noKeyTitled(/^Pass ‘.+’ did not open$/) },
  {
    name: 'pass-cancelled',
    matches: noKeyTitled(/^Pass ‘.+’ was cancelled for 10db’s update$/),
  },
  { name: 'hand-made-removed', matches: startsWith('hand-made-removed:') },
  { name: 'hand-made-spotlight-done', matches: startsWith('hand-made-spotlight-done:') },
  { name: 'flaky-check', matches: startsWith('flaky-check:') },
  // `docker-needed:` is a different prefix: that note asks whether Docker turns on, so it stays a card.
  { name: 'docker-on', matches: startsWith('docker-on:') },
  { name: 'auto-start-limit', matches: startsWith('auto-start-limit:') },
  { name: 'gatekeeper-scan', matches: startsWith('machine-gatekeeper-scan') },
  {
    // A report card shares the prefix: only the failed run's card, which has no answer, is a notice.
    name: 'radar-run-failed',
    matches: (c: OpenFlagRow) =>
      startsWith('radar-report:')(c) && c.title.startsWith('Radar run failed: '),
  },
  { name: 'agent-os-differs', matches: startsWith('agent-os-differs') },
  {
    // A failed run's card shares the prefix and is swept above; this is the report's own.
    name: 'radar-report-ready',
    matches: (c: OpenFlagRow) =>
      startsWith('radar-report:')(c) && c.title.startsWith('Report ready: '),
  },
  {
    name: 'app-start-failed',
    matches: (c: OpenFlagRow) =>
      startsWith('app-start:')(c) && c.title.endsWith("'s app did not start"),
  },
  {
    // A single write inside another task's claim: a notice unless its path is sensitive or a guardrail,
    // which stay the builder's card. The bulk card is left, as it may hold such a path.
    name: 'foreign-claim-write',
    matches: (c: OpenFlagRow) => {
      const path = c.foldKey?.match(/^stray-write:[^:]+:(?!bulk)(.+)$/)?.[1];
      return (
        // The card's words changed once; one raised before still carries the earlier title.
        (c.title === FOREIGN_CLAIM_TITLE || c.title === "Write inside another task's claim") &&
        path !== undefined &&
        !isSensitivePath(path) &&
        !isGuardrailPath(path)
      );
    },
  },
  {
    // The builder made the switch themselves, so the card only repeated it.
    name: 'rule-asks',
    matches: startsWith('rule-asks:'),
    reason: 'This rule asks now: the switch is in Activity.',
  },
  {
    // A failed set-up stays an ask; the proof and a closed pull request are only told.
    name: 'onboarding-proved',
    matches: (c: OpenFlagRow) =>
      startsWith('onboarding:')(c) &&
      c.tier !== CardTier.Status &&
      !c.foldKey?.endsWith(':file-changed') &&
      // These rows read no detail: a card raised since the marker is a status and never reaches this tier check.
      isEarlierCardTitle(c.title, CardType.AppProof),
    reason: "The app's set-up proof is in Activity.",
  },
  {
    name: 'project-file-changed',
    matches: (c: OpenFlagRow) =>
      startsWith('onboarding:')(c) &&
      c.tier !== CardTier.Status &&
      c.foldKey?.endsWith(':file-changed') === true,
    reason: 'The changed 10db.json is in Activity.',
  },
];

/** The notice type an open card is a leftover of, or null when it is an ask or a status. */
export function noticeTypeOf(card: OpenFlagRow): string | null {
  return NOTICE_TYPES.find((type) => type.matches(card))?.name ?? null;
}

const reasonOf = (card: OpenFlagRow): string =>
  NOTICE_TYPES.find((type) => type.matches(card))?.reason ?? NOTICE_SWEEP_REASON;

/**
 * Closes every open card of a kind that is a notice now, once at start. Each close is its own
 * write, so a sweep a restart cut short goes on at the next start; a card that closed meanwhile
 * is left as it is. Returns how many it closed.
 */
export function resolveNoticeCards(db: DbReader, inbox: Pick<InboxService, 'resolve'>): number {
  let closed = 0;
  for (const card of listOpenFlagRows(db)) {
    if (noticeTypeOf(card) === null) continue;
    inbox.resolve(card.id, reasonOf(card));
    closed += 1;
  }
  return closed;
}
