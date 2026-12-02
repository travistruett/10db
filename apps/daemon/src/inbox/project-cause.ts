import {
  BuilderOwns,
  CARD_NO_PUSH,
  CARD_OPENS,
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
import {
  CAUSE_SYMPTOMS,
  causeSymptomsOf,
  SymptomKind,
  withHoldingUp,
  withSymptom,
} from './cause-detail';
import { postNotice } from './notice';
import { flagCard } from './service';

/** The two causes that belong to a project: one card each, however many tasks they hold. */
export const ProjectCause = { Folder: 'folder', GateCrash: 'gate-infra' } as const;
export type ProjectCause = (typeof ProjectCause)[keyof typeof ProjectCause];

/** The answers a project cause card offers; the first of each is what the card recommends. */
export const ProjectCauseAnswer = {
  OpenWorkspaceSettings: 'Open Settings › Workspace',
  KeepSharedFolder: 'Keep Shared Folder',
  RunGateAgain: 'Run Gate Again',
  KeepWaiting: 'Keep Waiting',
} as const;
export type ProjectCauseAnswer = (typeof ProjectCauseAnswer)[keyof typeof ProjectCauseAnswer];

/** How long a folder cause stays open once nothing holds, writes or asks. */
export const FOLDER_QUIET_MS = 60 * 60_000;
/** A cause that reopens this soon after closing is on the board but not pushed again. */
export const REOPEN_QUIET_MS = 24 * 60 * 60_000;
/** Writes inside another task's claim that open the folder cause when they land within `CLAIM_WRITES_WINDOW_MS`. */
export const CLAIM_WRITES_TO_OPEN = 3;
const CLAIM_WRITES_WINDOW_MS = 60 * 60_000;
const CLAIM_WRITES_KEPT = 20;
/** Lines kept per list on the card, newest first. */
const LINES_KEPT = 50;
const LINES_SHOWN = 20;

/** The fold key of a project's cause card. */
export function projectCauseKey(cause: ProjectCause, projectId: ProjectId): string {
  return `cause:${cause}:${projectId}`;
}

/** The detail key holding when anything last touched the cause: its quiet hour counts from there. */
export const CAUSE_ACTIVITY_AT = 'activityAt';
/** The detail key holding when the cause opened. */
export const CAUSE_OPENED_AT = 'openedAt';
/** The detail key holding the gate-crash line's label. */
export const CAUSE_CRASH_LABEL = 'crashLabel';
/** The detail key holding the requests for another workspace counted on the folder cause. */
export const WORKSPACE_ASKS = 'workspaceAsks';
const CLAIM_WRITES = 'claimWrites';
/** The detail key marking a card as a project's cause, valued by which one. */
export const CAUSE_CARD = 'projectCause';

const Lines = z
  .array(z.object({ key: z.string(), line: z.string(), at: z.string() }))
  .max(LINES_KEPT);
type Lines = z.infer<typeof Lines>;

function linesOf(detail: Readonly<Record<string, Json>> | null | undefined, key: string): Lines {
  const parsed = Lines.safeParse(detail?.[key]);
  return parsed.success ? parsed.data : [];
}

/** The requests for another workspace on a folder cause, newest first; read back from the database, so parsed. */
export function workspaceAsksOf(detail: Readonly<Record<string, Json>> | null | undefined): Lines {
  return linesOf(detail, WORKSPACE_ASKS);
}

function withLine(lines: Lines, entry: Lines[number]): Lines {
  const without = lines.filter((l) => l.key !== entry.key);
  return [entry, ...without].slice(0, LINES_KEPT);
}

/** A card a raiser would attach: the fold key it is known by, and what the cause card says of it. */
export interface ProjectSymptom {
  readonly kind: SymptomKind;
  readonly foldKey: string;
  readonly line: string;
}

/** The project cause a kind of symptom belongs to; null for a kind that attaches elsewhere. */
export function projectCauseOf(kind: SymptomKind): ProjectCause | null {
  switch (kind) {
    case SymptomKind.GateHold:
    case SymptomKind.ClaimWrite:
    case SymptomKind.WorkspaceProposal:
      return ProjectCause.Folder;
    case SymptomKind.GateCrash:
      return ProjectCause.GateCrash;
    case SymptomKind.Stuck:
    case SymptomKind.WaitsOn:
      return null;
  }
}

/** The project's open cause card, if any. */
export function openProjectCause(
  db: DbReader,
  projectId: ProjectId,
  cause: ProjectCause,
): InboxItemDto | undefined {
  return findOpenByFoldKey(db, projectId, projectCauseKey(cause, projectId));
}

/** A time a cause card keeps in its detail (`CAUSE_ACTIVITY_AT`, `CAUSE_OPENED_AT`), or when the card was made. */
export function causeTimeOf(card: InboxItemDto, key: string): string {
  return z.string().safeParse(card.detail?.[key]).data ?? card.createdAt;
}

/** The words of a cause card, built from what its detail holds. */
interface Rendered {
  readonly title: string;
  readonly body: string;
  readonly options: readonly InboxOption[];
  readonly recommendation: string;
  readonly brief: CardBrief;
}

const plural = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

const FOLDER_OPTIONS: readonly InboxOption[] = [
  {
    label: ProjectCauseAnswer.OpenWorkspaceSettings,
    description:
      'Opens the project’s workspace setting, where you pick a shared folder or a copy for each task',
  },
  {
    label: ProjectCauseAnswer.KeepSharedFolder,
    description:
      'Closes this card and changes nothing; it comes back, without a push, if the folder holds tasks again within a day',
  },
];

const GATE_OPTIONS: readonly InboxOption[] = [
  {
    label: ProjectCauseAnswer.RunGateAgain,
    description: 'Stops the waiting and runs every held task’s gate again now',
  },
  {
    label: ProjectCauseAnswer.KeepWaiting,
    description:
      'Closes this card and changes nothing; held gates run again every 15 minutes by themselves',
  },
];

function listed(lines: Lines): string[] {
  const shown = lines.slice(0, LINES_SHOWN).map((l) => `- ${l.line}`);
  return lines.length > shown.length
    ? [...shown, `…and ${String(lines.length - shown.length)} more`]
    : shown;
}

function renderFolder(name: string, detail: Readonly<Record<string, Json>>): Rendered {
  const held = causeSymptomsOf(detail)?.keys.length ?? 0;
  const asks = workspaceAsksOf(detail);
  const writes = linesOf(detail, CLAIM_WRITES);
  const title =
    held > 0
      ? `${name}'s shared folder is holding ${plural(held, 'task', 'tasks')}`
      : `${name}'s shared folder is getting in the way`;
  const body = [
    'Every task in this project works in one folder, so one task’s files can stop another’s check, and one task can write inside another’s claim.',
    ...(asks.length === 0
      ? []
      : [
          '',
          `Asked for another workspace (${String(asks.length)}):`,
          ...listed(asks),
          'These are counted here; no task was made from them.',
        ]),
    ...(writes.length === 0
      ? []
      : ['', `Writes inside another task’s claim (${String(writes.length)}):`, ...listed(writes)]),
  ].join('\n');
  return {
    title,
    body: withHoldingUp(body, detail),
    options: FOLDER_OPTIONS,
    recommendation: ProjectCauseAnswer.OpenWorkspaceSettings,
    brief: {
      happened: clipText(`${title}.`, 200),
      yours:
        'Whether tasks share one folder or each get a copy is a setting of the project, and 10db does not change it for you.',
      did: [
        'Held each task’s check instead of failing it, with no attempt used.',
        'Listed which tasks wait, and whose files hold them.',
      ],
      ifLeft:
        'Held tasks keep waiting and run again as the files settle; the card closes itself after an hour with nothing new.',
    },
  };
}

function renderGateCrash(name: string, detail: Readonly<Record<string, Json>>): Rendered {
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
    options: GATE_OPTIONS,
    recommendation: ProjectCauseAnswer.RunGateAgain,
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

function render(
  cause: ProjectCause,
  name: string,
  detail: Readonly<Record<string, Json>>,
): Rendered {
  return cause === ProjectCause.Folder ? renderFolder(name, detail) : renderGateCrash(name, detail);
}

/** What one symptom changes on a cause's detail. */
function withSymptomIn(
  detail: Record<string, Json>,
  symptom: ProjectSymptom,
  now: string,
): Record<string, Json> {
  const entry = { key: symptom.foldKey, line: symptom.line, at: now };
  switch (symptom.kind) {
    case SymptomKind.WorkspaceProposal:
      return { ...detail, [WORKSPACE_ASKS]: withLine(linesOf(detail, WORKSPACE_ASKS), entry) };
    case SymptomKind.ClaimWrite:
      return { ...detail, [CLAIM_WRITES]: withLine(linesOf(detail, CLAIM_WRITES), entry) };
    case SymptomKind.GateHold:
    case SymptomKind.GateCrash:
    case SymptomKind.Stuck:
    case SymptomKind.WaitsOn:
      return { ...detail, [CAUSE_SYMPTOMS]: withSymptom(causeSymptomsOf(detail), entry) };
  }
}

/**
 * What the card already holds of `symptom`: whether it is new to it, and whether its line is unchanged (a
 * symptom past the shown lines has no line to compare, so it counts as unchanged).
 */
export function lookupSymptom(
  detail: Readonly<Record<string, Json>>,
  symptom: ProjectSymptom,
): { readonly isNew: boolean; readonly same: boolean } {
  const among = (lines: Lines): { isNew: boolean; same: boolean } => {
    const shown = lines.find((l) => l.key === symptom.foldKey);
    return { isNew: shown === undefined, same: shown?.line === symptom.line };
  };
  switch (symptom.kind) {
    case SymptomKind.WorkspaceProposal:
      return among(linesOf(detail, WORKSPACE_ASKS));
    case SymptomKind.ClaimWrite:
      return among(linesOf(detail, CLAIM_WRITES));
    case SymptomKind.GateHold:
    case SymptomKind.GateCrash:
    case SymptomKind.Stuck:
    case SymptomKind.WaitsOn: {
      const held = causeSymptomsOf(detail);
      const shown = held?.lines.find((l) => l.key === symptom.foldKey);
      const known = held?.keys.includes(symptom.foldKey) ?? false;
      return { isNew: !known, same: known && (shown?.line ?? symptom.line) === symptom.line };
    }
  }
}

function closedKey(key: string): string {
  return `cause_closed.${key}`;
}

/** Whether the cause under `key` closed within `REOPEN_QUIET_MS` of `now`. */
function closedRecently(db: DbReader, key: string, now: string): boolean {
  const at = getAppSetting(db, closedKey(key));
  return typeof at === 'string' && Date.parse(now) - Date.parse(at) < REOPEN_QUIET_MS;
}

/** Opens the project's cause card with `symptom` already on it. */
function openCause(
  ctx: WriteContext,
  projectId: ProjectId,
  cause: ProjectCause,
  symptoms: readonly ProjectSymptom[],
  crashLabel: string | null,
): InboxItemDto {
  const key = projectCauseKey(cause, projectId);
  const name = getProject(ctx.tx, projectId).name;
  let detail: Record<string, Json> = {
    [CAUSE_CARD]: cause,
    [CAUSE_OPENED_AT]: ctx.now,
    [CAUSE_ACTIVITY_AT]: ctx.now,
    ...(crashLabel === null ? {} : { [CAUSE_CRASH_LABEL]: crashLabel }),
    ...(cause === ProjectCause.Folder
      ? {
          [CARD_OPENS]: {
            to: 'settings',
            section: 'general',
            label: ProjectCauseAnswer.OpenWorkspaceSettings,
          },
        }
      : {}),
    ...(closedRecently(ctx.tx, key, ctx.now) ? { [CARD_NO_PUSH]: true } : {}),
  };
  for (const symptom of symptoms) detail = withSymptomIn(detail, symptom, ctx.now);
  const words = render(cause, name, detail);
  return flagCard(ctx, {
    projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: words.title,
    body: words.body,
    options: words.options,
    recommendation: words.recommendation,
    brief: words.brief,
    detail,
    foldKey: key,
  });
}

export type AttachResult = 'attached' | 'opened' | 'absent';

/**
 * Adds `symptom` to the project's cause card in the caller's write. With no card open it opens one when
 * `open` is set (and says `absent` when not). A request for another workspace is counted on the folder
 * card with its reason, never as a task; a repeat that says the same changes nothing.
 */
export function attachToProjectCause(
  ctx: WriteContext,
  projectId: ProjectId,
  symptom: ProjectSymptom,
  options: { readonly open: boolean; readonly crashLabel?: string },
): AttachResult {
  const cause = projectCauseOf(symptom.kind);
  if (cause === null) return 'absent';
  const card = openProjectCause(ctx.tx, projectId, cause);
  if (card === undefined) {
    if (!options.open) return 'absent';
    openCause(ctx, projectId, cause, [symptom], options.crashLabel ?? null);
    return 'opened';
  }
  const detail = card.detail ?? {};
  const { isNew, same } = lookupSymptom(detail, symptom);
  if (same) {
    touchCard(ctx, card, cause);
    return 'attached';
  }
  writeCard(
    ctx,
    card,
    cause,
    withSymptomIn({ ...detail, [CAUSE_ACTIVITY_AT]: ctx.now }, symptom, ctx.now),
  );
  // A hold or a crash already has its own notice from the runner; a write or a request has none.
  if (
    isNew &&
    (symptom.kind === SymptomKind.ClaimWrite || symptom.kind === SymptomKind.WorkspaceProposal)
  )
    postNotice(ctx, {
      tier: CardTier.Notice,
      projectId,
      taskId: null,
      key: `cause:${symptom.foldKey}`,
      tone: 'info',
      line: `${symptom.line} is counted on "${card.title}"`,
      body: 'It has no card of its own: it is listed on the project’s card for the shared folder.',
    });
  return 'attached';
}

/** Rewrites an open cause card from its detail. */
function writeCard(
  ctx: WriteContext,
  card: InboxItemDto,
  cause: ProjectCause,
  detail: Record<string, Json>,
): void {
  const words = render(cause, getProject(ctx.tx, card.projectId).name, detail);
  updateInboxItem(ctx, card.id, {
    title: words.title,
    body: words.body,
    options: words.options,
    detail,
  });
}

function touchCard(ctx: WriteContext, card: InboxItemDto, cause: ProjectCause): void {
  const detail = card.detail ?? {};
  if (detail[CAUSE_ACTIVITY_AT] === ctx.now) return;
  writeCard(ctx, card, cause, { ...detail, [CAUSE_ACTIVITY_AT]: ctx.now });
}

/** Says the cause is still going: a hold that stands touches it, so its quiet hour counts from now. */
export function touchProjectCause(
  ctx: WriteContext,
  projectId: ProjectId,
  cause: ProjectCause,
): void {
  const card = openProjectCause(ctx.tx, projectId, cause);
  if (card !== undefined) touchCard(ctx, card, cause);
}

/**
 * Closes the project's cause under `key` as resolved by 10db, and remembers when: one that opens again
 * within a day is not pushed. A card the builder already answered is not open, so only the memory is kept.
 */
export function closeCause(
  ctx: WriteContext,
  projectId: ProjectId,
  key: string,
  reason: string,
): void {
  const open = findOpenByFoldKey(ctx.tx, projectId, key);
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
  setAppSetting(ctx, closedKey(key), ctx.now);
}

/** The cause a fold key names, or null for a card that is not a project cause. */
export function projectCauseOfKey(key: string): { cause: ProjectCause; projectId: string } | null {
  for (const cause of Object.values(ProjectCause)) {
    const prefix = `cause:${cause}:`;
    if (key.startsWith(prefix)) return { cause, projectId: key.slice(prefix.length) };
  }
  return null;
}

const WRITES_SETTING = 'folder_cause.writes.';
const RecentWrites = z.array(z.object({ key: z.string(), line: z.string(), at: z.string() }));

/**
 * Counts writes inside another task's claim, on paths that are neither sensitive nor a guardrail. With the
 * folder cause open they attach to it. Without one they are kept for an hour, and the third in that hour
 * opens the cause with all of them on it. Answers whether they are on the card, so the caller leaves its
 * own notice out.
 */
export function noteClaimWrites(
  ctx: WriteContext,
  projectId: ProjectId,
  writes: readonly { readonly key: string; readonly line: string }[],
): boolean {
  const symptoms = writes.map((w) => ({
    kind: SymptomKind.ClaimWrite,
    foldKey: w.key,
    line: w.line,
  }));
  if (openProjectCause(ctx.tx, projectId, ProjectCause.Folder) !== undefined) {
    for (const s of symptoms) attachToProjectCause(ctx, projectId, s, { open: false });
    return true;
  }
  const setting = `${WRITES_SETTING}${projectId}`;
  const since = Date.parse(ctx.now) - CLAIM_WRITES_WINDOW_MS;
  const kept = (RecentWrites.safeParse(getAppSetting(ctx.tx, setting)).data ?? []).filter(
    (w) => Date.parse(w.at) >= since,
  );
  const fresh = writes.map((w) => ({ key: w.key, line: w.line, at: ctx.now }));
  const recent = [...fresh, ...kept.filter((k) => !fresh.some((f) => f.key === k.key))].slice(
    0,
    CLAIM_WRITES_KEPT,
  );
  if (recent.length < CLAIM_WRITES_TO_OPEN) {
    setAppSetting(ctx, setting, recent);
    return false;
  }
  setAppSetting(ctx, setting, []);
  openCause(
    ctx,
    projectId,
    ProjectCause.Folder,
    recent.map((w) => ({ kind: SymptomKind.ClaimWrite, foldKey: w.key, line: w.line })),
    null,
  );
  return true;
}
