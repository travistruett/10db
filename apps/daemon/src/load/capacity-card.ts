import type { InboxItemId } from '@10db/contracts';
import { BuilderOwns, CARD_OPENS, Urgency } from '@10db/contracts';
import { findOpenByFoldKey, listProjects, type DbReader } from '@10db/db';
import { CardTier, decidedByBuilder, type InboxService } from '../inbox';
import type { Logger } from '../log';
import { projectForMachineCard } from './card-project';

/** Where a floor is set: Settings › Capacity. */
const CAPACITY_SETTINGS = { to: 'settings', section: 'capacity', label: 'Open Capacity' } as const;

type FlagInput = Parameters<InboxService['flag']>[0];

export interface CapacityCardOptions {
  /** What is short, as the log names its card. */
  readonly name: string;
  readonly foldKey: string;
  /** When 10db takes the card back. */
  readonly when: string;
  readonly brief: NonNullable<FlagInput['brief']>;
  readonly db: DbReader;
  readonly inbox: Pick<InboxService, 'flag' | 'withdraw'>;
  readonly logger: Logger;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The one card that says a hold on new lanes is on: raised again only when its words change, and
 * withdrawn when the hold clears. A card a run before this one left open is withdrawn when this is
 * made.
 */
export function createCapacityCard(opts: CapacityCardOptions): {
  raise(content: { readonly title: string; readonly body: string }): void;
  clear(): void;
} {
  let card: { readonly id: InboxItemId; body: string } | null = null;

  for (const project of listProjects(opts.db)) {
    try {
      const stale = findOpenByFoldKey(opts.db, project.id, opts.foldKey);
      if (stale) opts.inbox.withdraw(stale.id);
    } catch (error) {
      opts.logger.error(
        { err: errorText(error) },
        `could not withdraw a ${opts.name} card left from before a restart`,
      );
    }
  }

  return {
    raise(content) {
      if (card?.body === content.body) return;
      const projectId = projectForMachineCard(opts.db);
      if (projectId === null) return;
      try {
        const item = opts.inbox.flag({
          projectId,
          workstreamId: null,
          tier: CardTier.Ask,
          urgency: Urgency.High,
          detail: { [CARD_OPENS]: CAPACITY_SETTINGS },
          closesWhen: { by: 'withdrawn', when: opts.when },
          decision: decidedByBuilder(BuilderOwns.YourHands),
          title: content.title,
          body: content.body,
          brief: opts.brief,
          foldKey: opts.foldKey,
          refresh: true,
        });
        card = { id: item.id, body: content.body };
      } catch (error) {
        opts.logger.error({ err: errorText(error) }, `could not raise the ${opts.name} card`);
      }
    },
    clear() {
      try {
        if (card) opts.inbox.withdraw(card.id);
      } catch (error) {
        opts.logger.error({ err: errorText(error) }, `could not withdraw the ${opts.name} card`);
      }
      card = null;
    },
  };
}
