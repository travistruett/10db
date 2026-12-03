import {
  BuilderOwns,
  CARD_NO_PUSH,
  CARD_RESOLUTION,
  clipText,
  InboxState,
  Urgency,
  type CardBrief,
  type CardResolution,
  type InboxItemDto,
  type InboxOption,
  type ProjectId,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  getAppSetting,
  getInboxItem,
  getProject,
  setAppSetting,
  updateInboxItem,
  type DbReader,
  type Json,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { BY_ANSWER, CardTier, decidedByBuilder } from './card-tier';
import { CAUSE_SYMPTOMS, causeSymptomsOf, withHoldingUp, withSymptom } from './cause-detail';
import { flagCard } from './service';

/** The answers a gate-crash card offers; the first is what the card recommends. */
export const GateCrashAnswer = {
  RunGateAgain: 'Run Gate Again',
  KeepWaiting: 'Keep Waiting',
} as const;
export type GateCrashAnswer = (typeof GateCrashAnswer)[keyof typeof GateCrashAnswer];

/** A cause that reopens this soon after closing is on the board but not pushed again. */
export const REOPEN_QUIET_MS = 24 * 60 * 60_000;

/** The detail key marking a card as a project's gate-crash cause. */
export const GATE_CRASH_CARD = 'gateCrashCause';
/** The detail key holding when the cause opened: the passing gates that close it are counted from there. */
export const CAUSE_OPENED_AT = 'openedAt';
/** The detail key holding the crash line's label. */
export const CAUSE_CRASH_LABEL = 'crashLabel';

/** The fold key of a project's gate-crash card. */
export function gateCrashKey(projectId: ProjectId): string {
  return `cause:gate-infra:${projectId}`;
}

/** The fold key a crashed run (or batch) is known by on the card: a repeat for the same one updates its line. */
export function crashedFoldKey(key: string): string {
  return `gate-crash:${key}`;
}

/** The project's open gate-crash card, if any. */
export function openGateCrashCause(db: DbReader, projectId: ProjectId): InboxItemDto | undefined {
  return findOpenByFoldKey(db, projectId, gateCrashKey(projectId));
}

/** When the cause opened, from its detail; the card's creation time when the detail doesn't say. */
export function crashOpenedAt(card: InboxItemDto): string {
  return z.string().safeParse(card.detail?.[CAUSE_OPENED_AT]).data ?? card.createdAt;
}

/** A crashed run as the cause card holds it. */
export interface GateCrashSymptom {
  readonly foldKey: string;
  readonly line: string;
}

/** Whether the card already holds `foldKey`, and whether its line is unchanged. */
export function lookupCrash(
  detail: Readonly<Record<string, Json>> | null | undefined,
  foldKey: string,
  line: string,
): { readonly isNew: boolean; readonly same: boolean } {
  const held = causeSymptomsOf(detail);
  const shown = held?.lines.find((l) => l.key === foldKey);
  const known = held?.keys.includes(foldKey) ?? false;
  // A symptom past the shown lines has no line to compare, so it counts as unchanged.
  return { isNew: !known, same: known && (shown?.line ?? line) === line };
}

const OPTIONS: readonly InboxOption[] = [
  {
    label: GateCrashAnswer.RunGateAgain,
    description: 'Stops the waiting and runs every held task’s gate again now',
  },
  {
    label: GateCrashAnswer.KeepWaiting,
    description:
      'Closes this card and changes nothing; held gates run again every 15 minutes by themselves',
  },
];

const plural = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

interface Rendered {
  readonly title: string;
  readonly body: string;
  readonly brief: CardBrief;
}

/** The words of the card, built from what its detail holds. */
function render(name: string, detail: Readonly<Record<string, Json>>): Rendered {
  const runs = causeSymptomsOf(detail)?.keys.length ?? 0;
  const label = z.string().safeParse(detail[CAUSE_CRASH_LABEL]).data ?? 'the check machinery';
  const title = `${name}'s gate keeps crashing: ${label} (${plural(runs, 'run', 'runs')})`;
  const body = withHoldingUp(
    `Tasks’ checks failed the same way within the hour: ${label}. That is the machinery, not their code, so they are not sent back and lose no attempt. Held gates run again every 15 minutes, and this card closes after two checks of the project pass.`,
    detail,
  );
  return {
    title,
    body,
    brief: {
      happened: clipText(`${title}.`, 200),
      yours:
        'A check that crashes is fixed by a command or a setting on your machine (a database, a checker), which only you can do.',
      did: [
        'Held each task’s gate instead of failing it, with no attempt used.',
        'Reruns each held gate every 15 minutes.',
      ],
      ifLeft:
        'Held gates keep rerunning every 15 minutes, and the card closes after two checks pass.',
    },
  };
}

const closedKey = (projectId: ProjectId): string => `cause_closed.${gateCrashKey(projectId)}`;

function closedRecently(db: DbReader, projectId: ProjectId, now: string): boolean {
  const at = getAppSetting(db, closedKey(projectId));
  return typeof at === 'string' && Date.parse(now) - Date.parse(at) < REOPEN_QUIET_MS;
}

function openCause(
  ctx: WriteContext,
  projectId: ProjectId,
  symptom: GateCrashSymptom,
  crashLabel: string,
): void {
  const detail: Record<string, Json> = {
    [GATE_CRASH_CARD]: true,
    [CAUSE_OPENED_AT]: ctx.now,
    [CAUSE_CRASH_LABEL]: crashLabel,
    [CAUSE_SYMPTOMS]: withSymptom(null, { key: symptom.foldKey, line: symptom.line, at: ctx.now }),
    ...(closedRecently(ctx.tx, projectId, ctx.now) ? { [CARD_NO_PUSH]: true } : {}),
  };
  const words = render(getProject(ctx.tx, projectId).name, detail);
  flagCard(ctx, {
    projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: words.title,
    body: words.body,
    options: OPTIONS,
    recommendation: GateCrashAnswer.RunGateAgain,
    brief: words.brief,
    detail,
    foldKey: gateCrashKey(projectId),
  });
}

export type AttachResult = 'attached' | 'opened' | 'absent';

/**
 * Adds a crashed run to the project's gate-crash card in the caller's write. With no card open it opens one
 * with this run's crash line on it when `open` is set, and says `absent` when not. A repeat that says the
 * same changes nothing.
 */
export function attachToGateCrashCause(
  ctx: WriteContext,
  projectId: ProjectId,
  symptom: GateCrashSymptom,
  options: { readonly open: boolean; readonly crashLabel?: string },
): AttachResult {
  const card = openGateCrashCause(ctx.tx, projectId);
  if (card === undefined) {
    if (!options.open) return 'absent';
    openCause(ctx, projectId, symptom, options.crashLabel ?? 'the check machinery');
    return 'opened';
  }
  const detail = card.detail ?? {};
  if (lookupCrash(detail, symptom.foldKey, symptom.line).same) return 'attached';
  const next: Record<string, Json> = {
    ...detail,
    [CAUSE_SYMPTOMS]: withSymptom(causeSymptomsOf(detail), {
      key: symptom.foldKey,
      line: symptom.line,
      at: ctx.now,
    }),
  };
  const words = render(getProject(ctx.tx, projectId).name, next);
  updateInboxItem(ctx, card.id, { title: words.title, body: words.body, detail: next });
  return 'attached';
}

/**
 * Closes the project's gate-crash card as resolved by 10db, and remembers when: one that opens again within
 * a day is not pushed. A card the builder already answered is not open, so only the memory is kept.
 */
export function closeGateCrashCause(ctx: WriteContext, projectId: ProjectId, reason: string): void {
  const open = openGateCrashCause(ctx.tx, projectId);
  if (open !== undefined) {
    const item = getInboxItem(ctx.tx, open.id);
    if (item.state === InboxState.Open) {
      const resolution: CardResolution = { by: '10db', reason };
      updateInboxItem(ctx, item.id, {
        state: InboxState.Resolved,
        detail: { ...item.detail, [CARD_RESOLUTION]: resolution },
      });
    }
  }
  setAppSetting(ctx, closedKey(projectId), ctx.now);
}
