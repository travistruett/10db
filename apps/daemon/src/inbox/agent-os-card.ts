import {
  AGENT_OS_DETAIL,
  BuilderOwns,
  Urgency,
  type AgentOsRow,
  type InboxItemDto,
} from '@10db/contracts';
import {
  deleteAppSetting,
  findOpenByFoldKey,
  getAppSetting,
  listProjects,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { CardTier, decidedByBuilder } from './card-tier';
import { flagCard, resolveCard } from './service';

const FOLD_KEY = 'agent-os-differs';
/** The differences last put on a card, so one the builder dismissed stays away until something new differs. */
const LISTED_KEY = 'agent_os.listed';
const Listed = z.object({ projectId: z.string(), rows: z.array(z.string()) });

const SAME = 'agent-os and Knowledge say the same now';

const openCards = (db: DbReader): InboxItemDto[] =>
  listProjects(db).flatMap((p) => {
    const card = findOpenByFoldKey(db, p.id, FOLD_KEY);
    return card === undefined ? [] : [card];
  });

const signature = (row: AgentOsRow): string =>
  JSON.stringify([row.topicKey, row.statement, row.recorded]);

function close(ctx: WriteContext, cards: readonly InboxItemDto[], reason: string): void {
  for (const card of cards) resolveCard(ctx, card.id, reason);
}

function words(row: AgentOsRow): string {
  return [
    `${row.topicKey}: ${row.title}`,
    `agent-os: ${row.statement}`,
    `10db: ${row.recorded ?? 'no record'}`,
  ].join('\n');
}

/** Closes the card because 10db can no longer read agent-os's principles; a dismissed one stays dismissed. */
export function withdrawAgentOsCard(ctx: WriteContext): void {
  const cards = openCards(ctx.tx);
  if (cards.length === 0) return;
  close(ctx, cards, '10db can no longer read the principles in agent-os');
  deleteAppSetting(ctx, LISTED_KEY);
}

/**
 * Keeps the one card that lists where agent-os and Knowledge differ in step with `rows`: raised for a
 * difference the builder has not seen, rewritten in place as rows change, and closed when none is left.
 * A repeat that says what the open card says writes nothing.
 */
export function settleAgentOsCard(
  ctx: WriteContext,
  folder: string,
  rows: readonly AgentOsRow[],
): void {
  const cards = openCards(ctx.tx);
  if (rows.length === 0) {
    close(ctx, cards, SAME);
    if (getAppSetting(ctx.tx, LISTED_KEY) !== undefined) deleteAppSetting(ctx, LISTED_KEY);
    return;
  }
  const open = cards[0];
  const projects = listProjects(ctx.tx);
  const listed = Listed.safeParse(getAppSetting(ctx.tx, LISTED_KEY)).data;
  if (open === undefined) {
    const seen = projects.some((p) => p.id === listed?.projectId) ? listed?.rows : undefined;
    if (seen !== undefined && rows.every((row) => seen.includes(signature(row)))) return;
  } else if (JSON.stringify(open.detail?.[AGENT_OS_DETAIL]) === JSON.stringify({ rows })) return;
  // The card is the builder's, not a project's: the first project carries it.
  const projectId = open?.projectId ?? projects[0]?.id;
  if (projectId === undefined) return;
  const count = rows.length === 1 ? '1 principle' : `${String(rows.length)} principles`;
  flagCard(ctx, {
    projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: 'nothing differs any more (agent-os/sync)' },
    decision: decidedByBuilder(BuilderOwns.ProductAndTaste),
    brief: {
      happened: `agent-os and 10db Knowledge differ on ${count}.`,
      yours: 'Only you say what your principles are, so 10db takes new words only when you do.',
      did: [
        'Compared each principle in agent-os with its All Projects record.',
        'Changed nothing, in agent-os or in Knowledge.',
      ],
      ifLeft: "Agents keep following Knowledge's words.",
    },
    title: `agent-os and Knowledge differ on ${count}`,
    body: [`From ${folder}/principles.md.`, ...rows.map(words)].join('\n\n'),
    detail: { [AGENT_OS_DETAIL]: { rows: rows.map((row) => ({ ...row })) } },
    foldKey: FOLD_KEY,
    refresh: true,
  });
  setAppSetting(ctx, LISTED_KEY, { projectId, rows: rows.map(signature) });
}
