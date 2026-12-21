import { BuilderOwns, CARD_OPENS, Urgency } from '@10db/contracts';
import { findOpenByFoldKey, listProjects } from '@10db/db';
import type { StateStore } from '../events';
import type { CreditsLow, CreditsSink } from '../judge';
import type { InboxService } from './service';
import { CardTier, decidedByBuilder } from './card-tier';
import { fitSentence } from './card-words';

const FOLD_KEY = 'openrouter-credits';
const RESOLVED =
  'The balance is above the low-balance line again, or decisions run on another account';

const usd = (amount: number): string => `$${Math.max(0, amount).toFixed(2)}`;

/** How long the balance lasts at the pace of recent spend, in words. */
function lastsText(low: CreditsLow): string {
  if (low.runwayDays === null)
    return 'Nothing was spent in the last 3 days, so it is not draining at the moment';
  if (low.runwayDays < 1) return 'At the pace of the last 3 days it lasts less than a day';
  const days = Math.round(low.runwayDays);
  return `At the pace of the last 3 days it lasts about ${String(days)} ${days === 1 ? 'day' : 'days'}`;
}

/**
 * Tells the builder the Decisions account's OpenRouter credit is running low: how much is left and roughly how long
 * it lasts. One card, which is also the one push (a builder card is pushed when it opens); it closes itself once
 * the balance is back above the line. A repeat of it while it is open changes nothing.
 */
export function createCreditsCard(deps: {
  readonly state: StateStore;
  readonly inbox: InboxService;
}): CreditsSink {
  const openCards = () =>
    listProjects(deps.state.db).flatMap((p) => {
      const card = findOpenByFoldKey(deps.state.db, p.id, FOLD_KEY);
      return card === undefined ? [] : [card];
    });
  return {
    raise(low) {
      if (openCards().length > 0) return true;
      // The card is the builder's, not a project's: the first project carries it.
      const projectId = listProjects(deps.state.db)[0]?.id;
      if (projectId === undefined) return false;
      deps.inbox.flag({
        projectId,
        workstreamId: null,
        tier: CardTier.Ask,
        urgency: Urgency.Normal,
        closesWhen: {
          by: 'withdrawn',
          when: 'the OpenRouter balance is back above the low-balance line',
        },
        decision: decidedByBuilder(BuilderOwns.Money),
        title: `OpenRouter credits are low: ${usd(low.remainingUsd)} left`,
        brief: {
          happened: fitSentence(`${lastsText(low)}.`),
          yours:
            'Only you can add credits or move Decisions to another account, in Settings › Accounts.',
          did: [`Read the balance and found it under ${usd(low.thresholdUsd)}.`],
          ifLeft:
            'When it runs out, rules decide in place of the call check and unattended tasks skip more. This card closes itself once the balance is back above the line.',
        },
        body: [
          `${low.accountLabel} has ${usd(low.remainingUsd)} of credit left (read ${low.readAt}). ${lastsText(low)}.`,
          `10db warns under ${usd(low.thresholdUsd)}: $5, or the last 3 days of spend (${usd(low.spentRecentUsd)}) when that is more.`,
          'When it runs out, rules decide in place of the call check and unattended tasks skip more. Add credits on openrouter.ai; this card closes itself once the balance is back above the line.',
        ].join('\n'),
        detail: {
          [CARD_OPENS]: { to: 'settings', section: 'accounts', label: 'Open Account Settings' },
        },
        foldKey: FOLD_KEY,
      });
      return true;
    },
    clear() {
      for (const card of openCards()) deps.inbox.resolve(card.id, RESOLVED);
    },
  };
}
