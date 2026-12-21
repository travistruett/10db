import { BuilderOwns, CARD_OPENS, type ProjectId, Urgency } from '@10db/contracts';
import { findOpenByFoldKey, getTask, getWorkstream, listProjects } from '@10db/db';
import { z } from 'zod';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { JudgeOutage, JudgeOutageSink } from '../judge';
import type { InboxService } from './service';
import { CardTier, decidedByBuilder } from './card-tier';
import { fitSentence, fitTitle } from './card-words';

const FOLD_KEY = 'judge-outage';
const RESOLVED = "10db's judge answers again, or is off";

/** The cause in words for a title: "OpenRouter has no credits", or "the provider can't answer". */
function outageCause(outage: JudgeOutage): string {
  return `${outage.provider} ${outage.cause}`;
}

/** The project the failing call belonged to, else the first project: the card is the builder's, not a project's. */
function projectOf(state: StateStore, outage: JudgeOutage): ProjectId | undefined {
  try {
    if (outage.taskId !== undefined) return getTask(state.db, outage.taskId).projectId;
    if (outage.workstreamId !== undefined)
      return getWorkstream(state.db, outage.workstreamId).projectId;
  } catch {
    // A task or lane removed since the call: any project carries the card.
  }
  return listProjects(state.db)[0]?.id;
}

/** How long a card stays up before it is raised again, which pushes it to the builder's phone once more. */
export const OUTAGE_PUSH_MS = 24 * 60 * 60 * 1000;

/** What the card keeps in its detail between tellings, so a restart carries on where it left off. */
const OutageDetail = z.object({
  outageSince: z.iso.datetime(),
  pushedAt: z.iso.datetime(),
  failedCalls: z.number().int().nonnegative(),
});
type OutageDetail = z.infer<typeof OutageDetail>;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function counted(n: number, unit: string): string {
  return `${String(n)} ${unit}${n === 1 ? '' : 's'}`;
}

/** The longest whole unit of a span: "3 days", "1 hour", "12 minutes". */
function lasted(ms: number): string {
  if (ms >= DAY_MS) return counted(Math.floor(ms / DAY_MS), 'day');
  if (ms >= HOUR_MS) return counted(Math.floor(ms / HOUR_MS), 'hour');
  return counted(Math.max(1, Math.floor(ms / MINUTE_MS)), 'minute');
}

/**
 * Tells the builder 10db's judge can't answer: what failed, what happens meanwhile and what clears it.
 * A cause only the builder can fix (no credits, a refused key, an expired sign-in) is one card, raised at
 * once at high urgency, that says how long the outage has lasted and how many calls have failed, and closes
 * itself when the judge answers again. While the outage lasts the card is raised anew each
 * `OUTAGE_PUSH_MS`, which pushes it again; a restart during the outage finds and keeps the same card instead of
 * raising a second one. A timeout or a 5xx may clear alone, so it is a notice in Activity and nothing is asked.
 */
export function createJudgeOutageCard(deps: {
  readonly state: StateStore;
  readonly inbox: InboxService;
  readonly clock: Clock;
}): JudgeOutageSink {
  const openCards = () =>
    listProjects(deps.state.db).flatMap((p) => {
      const card = findOpenByFoldKey(deps.state.db, p.id, FOLD_KEY);
      return card === undefined ? [] : [card];
    });
  return {
    raise(outage) {
      const [open] = openCards();
      if (open !== undefined && !outage.hard) return;
      const projectId = open?.projectId ?? projectOf(deps.state, outage);
      if (projectId === undefined) return;
      if (!outage.hard) {
        deps.inbox.notice({
          tier: CardTier.Notice,
          projectId,
          taskId: null,
          key: FOLD_KEY,
          tone: 'warning',
          line: "10db's judge can't answer for now",
          body: [
            `Decisions run on ${outage.provider === 'the provider' ? '' : `${outage.provider}, `}${outage.model}.`,
            `${outage.provider === 'the provider' ? 'The provider' : outage.provider} ${outage.cause}.`,
            'Until it answers again, the rules decide each case, so more actions are skipped than usually would be. A timeout or a server error like this usually clears by itself; a missing key, no credits or a refused sign-in raises a card at once.',
          ].join('\n'),
        });
        return;
      }
      const now = deps.clock.now();
      const before = OutageDetail.safeParse(open?.detail);
      const known = before.success ? before.data : null;
      const since = known === null ? outage.since : new Date(known.outageSince);
      const failedCalls = (known?.failedCalls ?? 0) + outage.newFailures;
      // Past a day since the last push the old card is withdrawn and a new one opens, which pushes again.
      const stale =
        open !== undefined &&
        known !== null &&
        now.getTime() - new Date(known.pushedAt).getTime() >= OUTAGE_PUSH_MS;
      if (stale) deps.inbox.withdraw(open.id);
      const pushedAt =
        open === undefined || stale || known === null ? now : new Date(known.pushedAt);
      const detail: OutageDetail = {
        outageSince: since.toISOString(),
        pushedAt: pushedAt.toISOString(),
        failedCalls,
      };
      deps.inbox.flag({
        projectId,
        workstreamId: null,
        tier: CardTier.Ask,
        urgency: Urgency.High,
        closesWhen: { by: 'withdrawn', when: 'the judge answers again (judge/outage)' },
        decision: decidedByBuilder(BuilderOwns.YourHands),
        title: fitTitle("10db's call check is down, so unattended tasks skip more"),
        brief: {
          happened: fitSentence(`${outageCause(outage)}, so rules decide in its place for now.`),
          yours:
            'Only you can fix the account the call check runs on, or pick another in Settings › Decisions.',
          did: [
            `Fell back to rules, which skip any call they are unsure of. ${failedCalls === 1 ? '1 call has' : `${String(failedCalls)} calls have`} failed over ${lasted(now.getTime() - since.getTime())}.`,
          ],
          ifLeft:
            'Unattended tasks keep skipping what the rules are unsure of. The card closes itself once the check answers.',
        },
        body: [
          `Decisions run on ${outage.provider === 'the provider' ? '' : `${outage.provider}, `}${outage.model}.`,
          `${outage.provider === 'the provider' ? 'The provider' : outage.provider} ${outage.cause}.`,
          `Down for ${lasted(now.getTime() - since.getTime())}; ${failedCalls === 1 ? '1 call has' : `${String(failedCalls)} calls have`} failed.`,
          'Until it answers, the rules decide each case, so more calls are skipped than usually would be.',
          `To fix it: ${outage.fix}, or pick another account or model for Decisions in Settings › Decisions. This card closes itself once the judge answers.`,
        ].join('\n'),
        detail: {
          [CARD_OPENS]: { to: 'settings', section: 'decisions', label: 'Open Decisions' },
          ...detail,
        },
        foldKey: FOLD_KEY,
        refresh: true,
      });
    },
    clear() {
      for (const card of openCards()) deps.inbox.resolve(card.id, RESOLVED);
    },
  };
}
