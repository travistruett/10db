import type { AgentOsRow } from '@10db/contracts';
import { deleteAppSetting, getAppSetting, setAppSetting, type WriteContext } from '@10db/db';
import { z } from 'zod';
import { CardTier } from './card-tier';
import { postNotice } from './notice';

const NOTICE_KEY = 'agent-os-differs';
/** The differences last told to the builder, so a difference already told is not told again. */
const LISTED_KEY = 'agent_os.listed';
const Listed = z.object({ rows: z.array(z.string()) });

const signature = (row: AgentOsRow): string =>
  JSON.stringify([row.topicKey, row.statement, row.recorded]);

function words(row: AgentOsRow): string {
  return [
    `${row.topicKey}: ${row.title}`,
    `agent-os: ${row.statement}`,
    `10db: ${row.recorded ?? 'no record'}`,
  ].join('\n');
}

/**
 * Tells the builder where agent-os and Knowledge differ, as an Activity notice: only they say what their
 * principles are, so 10db changes nothing in either. A difference already told is not told again, and
 * once none is left a new one is told afresh.
 */
export function settleAgentOsNotice(
  ctx: WriteContext,
  folder: string,
  rows: readonly AgentOsRow[],
): void {
  if (rows.length === 0) {
    if (getAppSetting(ctx.tx, LISTED_KEY) !== undefined) deleteAppSetting(ctx, LISTED_KEY);
    return;
  }
  const seen = Listed.safeParse(getAppSetting(ctx.tx, LISTED_KEY)).data?.rows;
  if (seen !== undefined && rows.every((row) => seen.includes(signature(row)))) return;
  const count = rows.length === 1 ? '1 principle' : `${String(rows.length)} principles`;
  postNotice(ctx, {
    tier: CardTier.Notice,
    projectId: null,
    taskId: null,
    key: NOTICE_KEY,
    tone: 'info',
    line: `agent-os and Knowledge differ on ${count}`,
    body: [
      `From ${folder}/principles.md. 10db changed nothing, in agent-os or in Knowledge; agents keep following Knowledge's words.`,
      ...rows.map(words),
    ].join('\n\n'),
  });
  setAppSetting(ctx, LISTED_KEY, { rows: rows.map(signature) });
}
