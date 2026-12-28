import { skippedBrief, skippedTitle } from './skipped-words';
import {
  cutWhole,
  Approval,
  CARD_NO_PUSH,
  CARD_RESOLUTION,
  cardType,
  CardType,
  type BatchDto,
  type CardResolution,
  type DaemonEvent,
  BuilderOwns,
  EventType,
  ConflictError,
  InboxKind,
  InboxState,
  isBuilderCard,
  isCardType,
  isFailedRunCard,
  NotFoundError,
  PrecedentScope,
  PrecedentState,
  isJudgeDoubt,
  visibleBlock,
  visibleLine,
  LimitName,
  SkipKind,
  SkippedActionId,
  TaskStatus,
  WorkstreamId,
  WorkstreamState,
  type BatchId,
  type InboxAnswer,
  type InboxItemDto,
  type InboxItemId,
  type InboxOption,
  type ProjectId,
  type SkippedActionDto,
  type TaskDto,
  Urgency,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  getBatch,
  updateInboxItem,
  approvePrecedent,
  approveSkips,
  batchInCopy,
  getTask,
  getWorkstreamRow,
  wasDoubtBlocked,
  insertSkipFollowUp,
  insertTask,
  listInbox,
  openItemsForWorkstream,
  skipFollowUpOf,
  lastConfigHead,
  lastListed,
  passHoldingTask,
  listSkipsForWorkstream,
  markListed,
  unlistedEndedRuns,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';
import type { Git } from '../git';
import { guardrailOf } from '../guardrails';
import { coverageLinesOf, coverageSection } from '../evals';
import {
  flagCard,
  rewordCard,
  BY_ANSWER,
  CardTier,
  decidedByBuilder,
  decidedByRule,
  WHOLE_BODY,
  blockDetail,
  BLOCK_TAIL_DETAIL,
  blockHeadOf,
  hasBlockRows,
  inputLines,
  type BlockRow,
  type InboxService,
} from '../inbox';
import type { Logger } from '../log';
import { defaultPrecedentKind, isStorableProgramKey, writtenConfig } from '../trust';
import { ownChangedPaths } from './run-commits';
import { checkoutOf } from './checkout';
import { guardrailHoldCardKey, holdRootOf } from './guardrail-hold';
import { followUpStart } from './follow-up-start';
import { sourceStateOf } from './skip-follow-up';

// Trust line §5: when an unattended run ends, one Inbox item lists what it skipped and the
// config it wrote, each once. It is marked in `skip_listings` in its own write, so a crash or a retry neither loses it nor repeats it.

/** The item's detail key: the run it lists. Its `skipIds` are the approvable skips it showed. */
export const SKIPPED_DETAIL = 'skippedRun';
/** The detail key set when the item lists config the run wrote. */
const CONFIG_DETAIL = 'listsConfig';
/** The body of a failed run's card above the skipped calls listed on it, so a later listing replaces them. */
const HEAD_DETAIL = 'skippedHead';
/** The skip the head above already reaches: only those after it are listed again under it. */
const HEAD_THROUGH_DETAIL = 'skippedHeadThrough';
/** The heading of the body's config section, and the one earlier cards carry. */
const CONFIG_HEADING =
  'Settings files this task changed, which run programs on your machine once they are in place:';
const EARLIER_CONFIG_HEADING = 'Config this task wrote, which runs only after you approve it:';
/** What opens a card that lists settings and no skipped call. It leads, so a folded long list can't hide it. */
const SETTINGS_ONLY_LEAD =
  'Dismiss only acknowledges this notice. It leaves the files and permissions as they are.';

const SkippedDetail = z.object({
  [SKIPPED_DETAIL]: WorkstreamId,
  skipIds: z.array(SkippedActionId),
});

/**
 * Whether a finished task's item still asks something of the builder for a doubt: it lists calls a follow-up can
 * run, and the run's lane said it couldn't do its job without calls only 10db's judge doubted (`recordDoubtBlocked`).
 */
const asksForDoubt = (db: DbReader, id: WorkstreamId, skipIds: readonly SkippedActionId[]) =>
  skipIds.length > 0 && wasDoubtBlocked(db, id);

/** The answers the item offers; the card shows them as written. */
export const SkippedChoice = {
  RunTheseNow: 'Run these now',
  RunAndMakeRoutine: 'Run and Make Routine',
  Dismiss: 'Dismiss',
} as const;
export type SkippedChoice = (typeof SkippedChoice)[keyof typeof SkippedChoice];

/** Told each kind of command Run and Make Routine made a standing approval, inside the answer's write. */
export type MadeRoutine = (kind: { programKey: string; scope: PrecedentScope }) => void;

export interface SkippedCardDeps {
  readonly state: StateStore;
  readonly git: Pick<Git, 'changedFilesSince' | 'head'>;
  readonly log: Logger;
}

/** Whether the pull request `batchId` ships into has an open guardrail hold card. */
function holdCardOpen(db: DbReader, projectId: ProjectId, batchId: BatchId): boolean {
  const batch = getBatch(db, batchId);
  return findOpenByFoldKey(db, projectId, guardrailHoldCardKey(holdRootOf(batch))) !== undefined;
}

/** What clears a skip no follow-up can run, in the builder's words. */
function clearedBy(kind: SkipKind): string {
  switch (kind) {
    case SkipKind.DockerOff:
      return 'turn Docker on in Settings › Sandbox';
    case SkipKind.SecretRead:
      return 'a lane never reads a secret file, so do that part yourself';
    case SkipKind.UnreadHazard:
    case SkipKind.HazardCard:
      return 'write it plainly or claim it';
    case SkipKind.EditorConfigWrite:
    case SkipKind.HomeRcWrite:
      return 'make the change yourself';
    case SkipKind.SafetyCheck:
      return 'only you can run it';
    case SkipKind.CantRunInLane:
      return "can't run in a lane: its program is outside what lanes may read. Use 10db's browser, or run it yourself";
    case SkipKind.MonitorNoCommand:
    case SkipKind.UnreadEditPath:
      return 'the agent can write it another way';
    case SkipKind.WebOrMcp:
    case SkipKind.UnknownTool:
    case SkipKind.MonitorSocket:
    case SkipKind.ReadOutside:
    case SkipKind.ConfigWrite:
    case SkipKind.EndlessLoop:
    case SkipKind.PassGit:
    case SkipKind.Deploy:
    case SkipKind.Escalation:
    case SkipKind.DefaultModeCard:
    case SkipKind.Classifier:
    case SkipKind.Host:
    case SkipKind.Question:
      // An approvable kind lands here only when its summary was cut: the builder never saw it whole.
      return 'it was too long to show whole, so run it yourself';
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

/** Agent-written text as one line of the item: a newline can't start a line of its own. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * A call as its lines: a program's command whole, or a tool's name over every input it was given, one line
 * each. The summary a skip keeps is the whole input unless it was too long, and a cut one is never approvable,
 * so every call that can be run shows all it will run; a cut one says so.
 */
function callText(skip: SkippedActionDto): { readonly text: string; readonly cut: boolean } {
  if (skip.kind === SkipKind.Host)
    return { text: `reach ${visibleLine(skip.summary)}`, cut: false };
  const text = skip.summary;
  const rest = text.startsWith(`${skip.toolName} `)
    ? text.slice(skip.toolName.length + 1).trimStart()
    : null;
  if (rest === null || !(rest.startsWith('{') || rest.startsWith('[')))
    return { text: visibleBlock(text), cut: false };
  try {
    const parsed = z.record(z.string(), z.unknown()).safeParse(JSON.parse(rest));
    if (parsed.success)
      return {
        text: [skip.toolName, ...inputLines(parsed.data).map((l) => `  ${l}`)].join('\n'),
        cut: false,
      };
  } catch {
    // A cut summary is not JSON; what it holds is shown as it is, and said to be partial.
  }
  return { text: visibleBlock(text), cut: true };
}

/** A card body with the eval suites the run's change touched closing it. */
function withEvals(db: DbReader, workstreamId: WorkstreamId, body: string): string {
  return [body, ...coverageSection(coverageLinesOf(db, workstreamId))].join('\n');
}

/** What a limit would do, as a sentence ends. */
const LIMIT_PHRASE: Readonly<Record<LimitName, string>> = {
  [LimitName.DestroysData]: "destroy data it didn't create",
  [LimitName.SendsDataOut]: 'send data out of this Mac',
  [LimitName.ReadsSecrets]: 'read secrets',
  [LimitName.WritesLive]: 'change a live system',
};

/** Why a call was skipped, in words: no limit's name and no judge's percentage, which the record keeps. */
function skipWhy(skip: SkippedActionDto): string {
  if (skip.limit !== null)
    return `10db wasn't sure this was safe: it may ${LIMIT_PHRASE[skip.limit]}`;
  const reason = oneLine(skip.reason);
  return /\d+% likely/.test(reason) ? "10db wasn't sure this was safe" : reason;
}

/** Why one call was skipped, or that only part of it was kept. */
function noteOf(skip: SkippedActionDto, cut: boolean, runnable: boolean): string {
  if (cut) return '10db kept only part of this call, so it cannot be run from here.';
  return runnable ? skipWhy(skip) : `Not something a follow-up can run: ${clearedBy(skip.kind)}.`;
}

/** What a shared reason says of several calls. */
const manyOf = (note: string): string =>
  note.replace('this was safe', 'these were safe').replace('it may', 'they may');

/** The skipped calls as rows of a block, and the settings text that goes with them. `config` is null when unread. */
export function skippedParts(
  skips: readonly SkippedActionDto[],
  config: readonly string[] | null,
  unread = config === null,
): { readonly rows: BlockRow[]; readonly tail: string | null } {
  const rows = skips
    .filter((s) => s.kind !== SkipKind.Question)
    .map((s) => {
      const { text, cut } = callText(s);
      return { text, note: noteOf(s, cut, s.approval !== Approval.None && !cut) };
    });
  const shared = new Set(rows.map((row) => row.note));
  const [only] = [...shared];
  const rowsOut =
    shared.size === 1 && rows.length > 1 && typeof only === 'string'
      ? rows.map((row) => ({ ...row, note: manyOf(only) }))
      : rows;
  const lines: string[] = [];
  if (unread) lines.push("10db couldn't read which config files this task changed.");
  if (config !== null && config.length > 0) {
    lines.push(
      'Settings files this task changed, which run programs on your machine once they are in place:',
    );
    for (const path of config) lines.push(`- ${oneLine(path)}`);
  }
  return { rows: rowsOut, tail: lines.length === 0 ? null : lines.join('\n') };
}

/** The same as plain text, for a reader that draws no block: each call whole, its reason under it. */
export function skippedBody(
  skips: readonly SkippedActionDto[],
  config: readonly string[] | null,
  unread = config === null,
): string {
  const { rows, tail } = skippedParts(skips, config, unread);
  const notes = new Set(rows.map((row) => row.note));
  const [shared] = [...notes];
  // One reason for every call is said once, above them.
  const once = notes.size === 1 && rows.length > 1 && typeof shared === 'string' ? shared : null;
  const calls = rows.map((row) =>
    row.note === null || once !== null ? row.text : `${row.text}\n  (${row.note})`,
  );
  return [once, calls.join('\n\n'), tail]
    .filter((part) => part !== null && part !== '')
    .join('\n\n');
}

const DISMISS: InboxOption = {
  label: SkippedChoice.Dismiss,
  description: 'The calls stay skipped and the task stays as it is.',
};

/** Run these now, worded by whether the follow-up would start now or wait for the source to ship. */
function runOption(waits: boolean): InboxOption {
  return {
    label: SkippedChoice.RunTheseNow,
    description: waits
      ? 'Starts a follow-up that runs them with your approval once the task is merged.'
      : 'Starts a follow-up task that runs them with your approval.',
  };
}

/**
 * Whether every skip a follow-up would run is 10db's judge's doubt: no limit named and a program key. Only then is
 * Run and Make Routine offered, since a kind is approved from its skips, and a skip that names a limit never makes
 * one.
 */
function makesRoutine(skips: readonly SkippedActionDto[]): boolean {
  return skips.length > 0 && skips.every((s) => isJudgeDoubt(s) && s.programKey !== null);
}

/** The skips of a run a follow-up can run approved. */
export const approvableOf = (skips: readonly SkippedActionDto[]): SkippedActionDto[] =>
  skips.filter((s) => s.kind !== SkipKind.Question && s.approval !== Approval.None);

/** Run and Make Routine: Run these now, and a standing approval for the kind of each call it runs. */
const ROUTINE_OPTION: InboxOption = {
  label: SkippedChoice.RunAndMakeRoutine,
  description: 'Runs them, and treats each kind of command as routine in this project from now on.',
};

/** The options that run a run's skips: Run these now, and Run and Make Routine where every skip allows it. */
function runOptions(skips: readonly SkippedActionDto[], waits: boolean): InboxOption[] {
  return approvableOf(skips).length === 0
    ? []
    : [runOption(waits), ...(makesRoutine(approvableOf(skips)) ? [ROUTINE_OPTION] : [])];
}

/**
 * The paths the run's own commits and uncommitted work changed since `since` (its base when null),
 * leaving out what a merge of the base brought in, and the commit they were read through; null when
 * they can't be read.
 */
async function changedPaths(
  deps: SkippedCardDeps,
  workstreamId: WorkstreamId,
  since: string | null,
): Promise<{ readonly paths: string[]; readonly head: string } | null> {
  const db = deps.state.db;
  const row = getWorkstreamRow(db, workstreamId);
  const from = since ?? row.baseHead;
  if (from === null) return null;
  try {
    const checkout = checkoutOf(db, row);
    // Read first: a commit after it is read again by the next check, never skipped.
    const head = await deps.git.head(checkout);
    return {
      paths: await ownChangedPaths({ db, git: deps.git }, row, checkout, from),
      head,
    };
  } catch (error) {
    deps.log.warn(
      { workstreamId, err: error instanceof Error ? error.message : String(error) },
      "the run's changed paths could not be read for its skipped item",
    );
    return null;
  }
}

/**
 * The run an event may have given a skipped item to: a run that just ended, or the run of a skip just
 * recorded, which may have ended before its late report arrived. A skip during a live run costs
 * `raiseSkippedCard` one row read.
 */
export function skipCardRunOf(event: DaemonEvent): WorkstreamId | null {
  if (event.type === EventType.WorkstreamChanged) {
    const to = event.data['to'];
    if (to !== WorkstreamState.Done && to !== WorkstreamState.Failed) return null;
    return WorkstreamId.safeParse(event.entityId).data ?? null;
  }
  if (event.type === EventType.TaskChanged && event.data['skipped'] !== undefined)
    return WorkstreamId.safeParse(event.data['workstreamId']).data ?? null;
  return null;
}

/**
 * Raises the item for an ended unattended run with something no earlier item of it listed, and marks
 * the run checked either way. A cancelled, running or pass run raises none.
 */
export async function raiseSkippedCard(
  deps: SkippedCardDeps,
  workstreamId: WorkstreamId,
): Promise<void> {
  const db = deps.state.db;
  const row = getWorkstreamRow(db, workstreamId);
  if (row.state !== WorkstreamState.Done && row.state !== WorkstreamState.Failed) return;
  const last = lastListed(db, workstreamId);
  const pass = passHoldingTask(db, getTask(db, row.taskId)) !== undefined;
  // A question an older run recorded as a skip is no longer listed: a lane's question has its own card.
  const skips = pass
    ? []
    : listSkipsForWorkstream(db, workstreamId, last ?? undefined).filter(
        (s) => s.kind !== SkipKind.Question,
      );
  // Each ending lists the config changed since the last check that read it; a pass lists none.
  const config = pass
    ? { paths: [], head: null }
    : await changedPaths(deps, workstreamId, lastConfigHead(db, workstreamId));
  // A guardrail path the run's held pull request already shows on its hold card (Merge, Close) is that card's
  // to approve, so it is left off this one. With no open hold card (a local copy, a failed run, a pull request
  // not read yet) this card is the only notice of it, so every config path stays listed. A hold card raised
  // later leaves this card as it was.
  const holdOpen = row.batchId !== null && holdCardOpen(db, row.projectId, row.batchId);
  const written =
    config === null
      ? null
      : writtenConfig(config.paths).filter((path) => !holdOpen || guardrailOf(path) === null);
  const configHead = config?.head ?? null;
  const through = skips.at(-1)?.id ?? last ?? null;
  const listed = deps.state.write((ctx: WriteContext): boolean => {
    // Another check of the run got here first while the paths were read.
    if (lastListed(ctx.tx, workstreamId) !== last) return false;
    if (skips.length === 0 && (written === null || written.length === 0)) {
      markListed(ctx, workstreamId, through, null, configHead);
      return true;
    }
    const task = getTask(ctx.tx, row.taskId);
    // Config git couldn't list is unknown, not written: such a card still closes with its task.
    const listsConfig = written !== null && written.length > 0;
    const skipIds = approvableOf(skips).map((s) => s.id);
    // A finished task's skipped calls are in its drawer, which offers Run These Now; only config it
    // wrote, which waits on the builder's approval, and doubted calls its lane needed still need a card.
    if (
      task.status !== TaskStatus.Open &&
      !listsConfig &&
      !asksForDoubt(ctx.tx, workstreamId, skipIds)
    ) {
      markListed(ctx, workstreamId, through, null, configHead);
      return true;
    }
    // A failed run already shows its builder a card: the skipped calls go on that one.
    const failed =
      row.state === WorkstreamState.Failed
        ? openItemsForWorkstream(ctx.tx, workstreamId).find(
            (i) => i.kind === InboxKind.Flag && i.state === InboxState.Open && isFailedRunCard(i),
          )
        : undefined;
    if (failed !== undefined) {
      // The calls an answer runs are drawn whole above the answers, under the failure they came with; the body
      // keeps them as text for a reader that draws no block. A card listed before keeps its first failure.
      const stored = failed.detail?.[HEAD_DETAIL];
      // A card that already lists this run is listed again whole: every call of it and every config file it
      // named, once, over one Run these now.
      const relisting = failed.detail?.[SKIPPED_DETAIL] === workstreamId;
      const head =
        typeof stored === 'string' ? stored : (blockHeadOf(failed.detail) ?? failed.body);
      // A card listed without keeping its head holds that listing in its body, so it stays as the head and
      // only the calls after it are listed under it.
      const legacy = relisting && typeof stored !== 'string' && blockHeadOf(failed.detail) === null;
      const kept = SkippedActionId.safeParse(failed.detail?.[HEAD_THROUGH_DETAIL]);
      const headThrough = legacy ? (last ?? null) : kept.success ? kept.data : null;
      const all = !relisting
        ? skips
        : listSkipsForWorkstream(ctx.tx, workstreamId, headThrough ?? undefined).filter(
            (s) => s.kind !== SkipKind.Question,
          );
      // The files listed before are kept when git can't be read now, and none the head names is said twice.
      const inHead = new Set(relisting ? configListedIn(head) : []);
      const earlier = relisting ? configListedIn(failed.body).filter((f) => !inHead.has(f)) : [];
      const config =
        written === null && earlier.length === 0
          ? null
          : [...new Set([...earlier, ...(written ?? []).filter((f) => !inHead.has(f))])];
      const skipIds = approvableOf(all).map((s) => s.id);
      // The builder answers for every call to run and config file listed, so such a listing is kept whole.
      const approves = skipIds.length > 0 || (config !== null && config.length > 0);
      const parts = skippedParts(all, config, written === null);
      const evals = coverageSection(coverageLinesOf(ctx.tx, workstreamId));
      // What a later rewording put above the head stays above it.
      const lead = relisting ? failed.body.indexOf(head.slice(0, 80)) : -1;
      const above = lead > 0 ? failed.body.slice(0, lead) : '';
      rewordCard(
        ctx,
        failed.id,
        `${above}${head}\n\n${withEvals(ctx.tx, workstreamId, skippedBody(all, config, written === null))}`,
        {
          // Closing itself adds to the card; the builder can still dismiss a notice they have read.
          options: [
            ...failed.options.filter(
              (o) =>
                o.label !== DISMISS.label &&
                o.label !== ROUTINE_OPTION.label &&
                (skipIds.length === 0 || o.label !== SkippedChoice.RunTheseNow),
            ),
            ...(skipIds.length === 0
              ? []
              : runOptions(
                  all,
                  followUpStart(sourceStateOf(ctx.tx, workstreamId)).kind === 'wait',
                )),
            DISMISS,
          ],
          detail: {
            ...failed.detail,
            [SKIPPED_DETAIL]: workstreamId,
            [HEAD_DETAIL]: head,
            [HEAD_THROUGH_DETAIL]: headThrough,
            skipIds,
            ...(approves ? { [WHOLE_BODY]: true } : {}),
            ...(approves && parts.rows.length > 0
              ? blockDetail(
                  parts.rows,
                  [parts.tail ?? '', ...evals].filter((part) => part !== '').join('\n') || null,
                  head,
                )
              : {}),
          },
        },
      );
      markListed(ctx, workstreamId, through, failed.id, configHead);
      return true;
    }
    // Only config waiting on approval, or a doubt the lane was refused a hold on, is the builder's to answer.
    // Any other listing is a status that shows in Activity and the night report: its calls are in the task's
    // drawer, which offers Run These Now.
    const asks = listsConfig || asksForDoubt(ctx.tx, workstreamId, skipIds);
    const tells = !asks;
    // Any skip, runnable or not, keeps the skipped heading.
    const settingsOnly = skips.length === 0 && listsConfig;
    const listing = skippedBody(skips, written);
    const parts = skippedParts(skips, written);
    const evals = coverageSection(coverageLinesOf(ctx.tx, workstreamId));
    const card = {
      projectId: row.projectId,
      workstreamId: null,
      urgency: Urgency.Normal,
      title: skippedTitle(settingsOnly, skips.length, skipIds.length, asks),
      body: withEvals(
        ctx.tx,
        workstreamId,
        settingsOnly ? `${SETTINGS_ONLY_LEAD}\n\n${listing}` : listing,
      ),
      recommendation: null,
      brief: skippedBrief({
        settingsOnly,
        skipped: skips.length,
        listsConfig,
        asks,
      }),
      detail: {
        ...cardType(settingsOnly ? CardType.SettingsChanged : CardType.SkippedCalls),
        [SKIPPED_DETAIL]: workstreamId,
        skipIds,
        // Only config waiting on the builder's approval is worth a push; skipped calls are in the task's
        // drawer too, which offers Run These Now.
        ...(listsConfig ? { [CONFIG_DETAIL]: true } : { [CARD_NO_PUSH]: true }),
        ...(asks ? { [WHOLE_BODY]: true } : {}),
        // The calls an answer approves are drawn as one block, each whole, above the answers.
        ...(asks && !settingsOnly && parts.rows.length > 0
          ? blockDetail(
              parts.rows,
              [parts.tail ?? '', ...evals].filter((part) => part !== '').join('\n') || null,
            )
          : {}),
      },
      foldKey: `skipped:${workstreamId}:${through ?? 'none'}:${configHead ?? 'none'}`,
    };
    const item = tells
      ? flagCard(ctx, {
          ...card,
          tier: CardTier.Status,
          closesWhen: {
            by: 'withdrawn',
            when: 'the task finishes or is abandoned (closeFinishedSkippedCards)',
          },
          decision: decidedByRule(),
        })
      : flagCard(ctx, {
          ...card,
          tier: CardTier.Ask,
          closesWhen: BY_ANSWER,
          decision: decidedByBuilder(BuilderOwns.Guardrails),
          options:
            skipIds.length === 0
              ? [DISMISS]
              : [
                  ...runOptions(
                    skips,
                    followUpStart(sourceStateOf(ctx.tx, workstreamId)).kind === 'wait',
                  ),
                  DISMISS,
                ],
        });
    markListed(ctx, workstreamId, through, item.id, configHead);
    return true;
  });
  // The check that got here first may have read before a skip recorded while this one read git (a late
  // report after the run ended): read again from what it listed. Each pass follows another check's write,
  // so this ends.
  if (!listed) await raiseSkippedCard(deps, workstreamId);
}

/** Raises the item of every ended run a crash or a restart left unchecked; runs after recovery. */
export async function sweepUnlistedRuns(deps: SkippedCardDeps): Promise<void> {
  for (const id of unlistedEndedRuns(deps.state.db)) {
    try {
      await raiseSkippedCard(deps, id);
    } catch (error) {
      deps.log.warn(
        { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
        'the skipped item of an ended run could not be raised',
      );
    }
  }
}

/**
 * Closes every open item of a run whose task has finished or been abandoned, which a later run of the
 * task finishing makes it: the calls it lists are in the task's drawer, which offers Run These Now. An
 * item of a finished task that lists config the run wrote stays, since that config waits on the
 * builder's approval. Returns how many it closed.
 */
export function closeFinishedSkippedCards(
  db: DbReader,
  inbox: Pick<InboxService, 'resolve'>,
): number {
  let closed = 0;
  for (const item of listInbox(db, { states: [InboxState.Open] })) {
    if (item.kind !== InboxKind.Flag) continue;
    const run = WorkstreamId.safeParse(item.detail?.[SKIPPED_DETAIL]);
    if (!run.success) continue;
    let status: TaskStatus;
    try {
      status = getTask(db, getWorkstreamRow(db, run.data).taskId).status;
    } catch (error) {
      // A run or task no longer stored leaves nothing to act on.
      if (!(error instanceof NotFoundError)) throw error;
      status = TaskStatus.Cancelled;
    }
    if (status === TaskStatus.Open) continue;
    // Config waiting on approval, and runnable calls the lane needed that only the judge doubted, outlast the task.
    if (
      status === TaskStatus.Done &&
      (item.detail?.[CONFIG_DETAIL] === true ||
        asksForDoubt(db, run.data, SkippedDetail.safeParse(item.detail).data?.skipIds ?? []))
    )
      continue;
    inbox.resolve(
      item.id,
      status === TaskStatus.Done ? 'The task is done.' : 'The task was abandoned.',
    );
    closed += 1;
  }
  return closed;
}

/**
 * Closes, once at start, each open skipped-calls card of an earlier daemon that is a status now: no config
 * waits on approval and no doubt holds a lane. The calls stay in the task's drawer and the Report. A card that
 * rides on a failed run's card is that card's own and is left. Returns how many it closed.
 */
export function closeSkippedCardsThatTell(
  db: DbReader,
  inbox: Pick<InboxService, 'resolve'>,
): number {
  let closed = 0;
  for (const item of listInbox(db, { states: [InboxState.Open] })) {
    if (item.kind !== InboxKind.Flag || !isCardType(item, CardType.SkippedCalls)) continue;
    if (!isBuilderCard(item) || item.detail?.[CONFIG_DETAIL] === true) continue;
    const listed = SkippedDetail.safeParse(item.detail);
    if (!listed.success || asksForDoubt(db, listed.data[SKIPPED_DETAIL], listed.data.skipIds))
      continue;
    inbox.resolve(
      item.id,
      "Its skipped calls are in the task's drawer, where Run These Now is, and in the Report.",
    );
    closed += 1;
  }
  return closed;
}

/** The most of a skip's reason the follow-up's description quotes. */
const FOLLOW_UP_REASON_MAX = 200;

/**
 * One approved call in the follow-up's description, its summary and reason quoted as JSON strings,
 * so agent-written text can't close the quote and read as instructions.
 */
const followUpLine = (s: SkippedActionDto): string =>
  `- ${JSON.stringify(s.summary)}: skipped because ${JSON.stringify(s.reason.slice(0, FOLLOW_UP_REASON_MAX))}`;

/** The follow-up's own criterion, before the source's. */
const FOLLOW_UP_CRITERION =
  'Each approved call has run, and what it held up in the earlier run is done.';

/** The longest source title the follow-up's own title quotes whole. */
const SOURCE_TITLE_MAX = 160;

/**
 * Run these now, in the answer's own write: the follow-up task, its approvals (exactly the skips the
 * item listed) and its follow-up row. Answers whether it made one, so the caller starts it once the
 * write commits. A source whose run is being retried, or that already has a follow-up, is refused.
 */
export function applySkippedChoice(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
  routine?: MadeRoutine,
): boolean {
  if (
    item.kind !== InboxKind.Flag ||
    (answer.choice !== SkippedChoice.RunTheseNow &&
      answer.choice !== SkippedChoice.RunAndMakeRoutine)
  )
    return false;
  // The detail is the item's own JSON, written when it was raised.
  const detail = SkippedDetail.safeParse(item.detail);
  if (!detail.success) return false;
  insertFollowUp(
    ctx,
    detail.data[SKIPPED_DETAIL],
    detail.data.skipIds,
    answer.choice === SkippedChoice.RunAndMakeRoutine
      ? { sourceInboxId: item.id, ...(routine === undefined ? {} : { told: routine }) }
      : null,
  );
  return true;
}

/**
 * Run These Now from the task's drawer, in the caller's write: the follow-up for every call the run
 * skipped that a follow-up can run approved, refused as the card's answer is. With `routine` it is Run and
 * Make Routine, which also approves each call's kind and tells `routine` each one.
 */
export function runSkippedCalls(
  ctx: WriteContext,
  source: WorkstreamId,
  routine?: MadeRoutine,
): TaskDto {
  const ids = approvableOf(listSkipsForWorkstream(ctx.tx, source)).map((s) => s.id);
  return insertFollowUp(
    ctx,
    source,
    ids,
    routine === undefined ? null : { sourceInboxId: null, told: routine },
  );
}

/**
 * Approves the kind of each skip, in the follow-up's write: an `active` row per program key, with the skips'
 * summaries as its examples, which also brings back a declined or revoked kind. The kind is `copy` scoped only when
 * every skip of the key ran in a copy. The hash of what it runs is read after the write commits.
 */
function makeKindsRoutine(
  ctx: WriteContext,
  projectId: ProjectId,
  skips: readonly SkippedActionDto[],
  sourceInboxId: InboxItemId | null,
  told: MadeRoutine | undefined,
): void {
  const byKey = new Map<string, SkippedActionDto[]>();
  for (const skip of skips) {
    if (skip.programKey === null || !isStorableProgramKey(skip.programKey)) continue;
    byKey.set(skip.programKey, [...(byKey.get(skip.programKey) ?? []), skip]);
  }
  for (const [programKey, of] of byKey) {
    const inCopy = of.every((s) => {
      return batchInCopy(ctx.tx, getWorkstreamRow(ctx.tx, s.workstreamId).batchId);
    });
    const scope = inCopy ? PrecedentScope.Copy : PrecedentScope.Project;
    approvePrecedent(ctx, {
      projectId,
      programKey,
      scope,
      kind: defaultPrecedentKind(programKey),
      examples: of.map((s) => s.summary),
      runsHash: null,
      state: PrecedentState.Active,
      sourceInboxId,
    });
    told?.({ programKey, scope });
  }
}

/** The follow-up task, its approvals (exactly `ids`) and its follow-up row. */
function insertFollowUp(
  ctx: WriteContext,
  source: WorkstreamId,
  ids: readonly SkippedActionId[],
  makeRoutine: { readonly sourceInboxId: InboxItemId | null; readonly told?: MadeRoutine } | null,
): TaskDto {
  if (ids.length === 0) throw new ConflictError('Nothing this item lists can be run approved');
  const row = getWorkstreamRow(ctx.tx, source);
  const sourceTask = getTask(ctx.tx, row.taskId);
  if (row.state !== WorkstreamState.Done && row.state !== WorkstreamState.Failed)
    throw new ConflictError(
      `"${sourceTask.title}" is being retried; Run these now waits until its run ends.`,
    );
  const existing = skipFollowUpOf(ctx.tx, source);
  if (existing !== null)
    throw new ConflictError(`"${sourceTask.title}" already has the follow-up "${existing.title}".`);
  const listed = new Set<string>(ids);
  // Only what the builder saw whole and may approve; a cut summary is never approvable.
  const approved = listSkipsForWorkstream(ctx.tx, source).filter(
    (s) => listed.has(s.id) && s.approval !== Approval.None,
  );
  if (approved.length === 0) throw new ConflictError('Nothing this item lists can be run approved');
  if (makeRoutine !== null && !makesRoutine(approved))
    throw new ConflictError(
      'Run and Make Routine needs every call to be one 10db’s judge doubted, with no limit named.',
    );
  const quoted =
    sourceTask.title.length > SOURCE_TITLE_MAX
      ? `${cutWhole(sourceTask.title, SOURCE_TITLE_MAX)}…`
      : sourceTask.title;
  const task = insertTask(ctx, row.projectId, {
    title: `Run what "${quoted}" skipped`,
    description: [
      `The builder approved these calls, which an earlier run of "${sourceTask.title}" skipped. Run them, then finish what that run left undone because of them.`,
      ...approved.map(followUpLine),
      // The source's scope comes along, so the follow-up is checked against what the source promised.
      // Quoted as one JSON string, as the calls are, so none of it reads as an approved call.
      ...(sourceTask.description.trim() === ''
        ? []
        : ['', `What "${quoted}" set out to do: ${JSON.stringify(sourceTask.description)}`]),
    ].join('\n'),
    acceptanceCriteria: [
      FOLLOW_UP_CRITERION,
      // A follow-up of a follow-up already holds this line.
      ...sourceTask.acceptanceCriteria.filter((c) => c !== FOLLOW_UP_CRITERION),
    ],
    areas: sourceTask.areas,
  });
  approveSkips(
    ctx,
    task.id,
    approved.map((s) => s.id),
  );
  insertSkipFollowUp(ctx, {
    taskId: task.id,
    sourceWorkstreamId: source,
    sourceBatchId: row.batchId,
  });
  if (makeRoutine !== null)
    makeKindsRoutine(ctx, row.projectId, approved, makeRoutine.sourceInboxId, makeRoutine.told);
  return task;
}

/** The card's body with the `held` paths taken out of its config section, and what is left in it. */
function withoutHeldConfig(
  body: string,
  held: ReadonlySet<string>,
): {
  body: string;
  changed: boolean;
  config: number;
  skips: boolean;
} {
  const lines = body.split('\n');
  const at = lines.findIndex((l) => l === CONFIG_HEADING || l === EARLIER_CONFIG_HEADING);
  // A call listed in the card, approvable or not, keeps it open.
  const skips = lines.some((l) =>
    /^(10db skipped \d+ calls? |Skipped, and not something|Questions it would have asked)/.test(l),
  );
  if (at === -1) return { body, changed: false, config: 0, skips };
  let end = at + 1;
  while (lines[end]?.startsWith('- ') === true) end += 1;
  const kept = lines.slice(at + 1, end).filter((l) => !held.has(l.slice(2)));
  if (kept.length === end - at - 1) return { body, changed: false, config: kept.length, skips };
  const head = lines.slice(0, at);
  const tail = lines.slice(end);
  if (kept.length === 0 && head.at(-1) === '') head.pop();
  const out = [...head, ...(kept.length === 0 ? [] : [lines[at] ?? '', ...kept]), ...tail];
  return { body: out.join('\n'), changed: true, config: kept.length, skips };
}

/** The config files a card's body names. */
function configListedIn(body: string): string[] {
  const lines = body.split('\n');
  const found: string[] = [];
  for (const [at, line] of lines.entries()) {
    if (line !== CONFIG_HEADING && line !== EARLIER_CONFIG_HEADING) continue;
    for (let n = at + 1; lines[n]?.startsWith('- ') === true; n += 1)
      found.push(lines[n]?.slice(2) ?? '');
  }
  return found;
}

/** A card's detail with the held paths taken off the settings text under its block. */
function withoutHeldTail<T>(
  detail: Readonly<Record<string, T>>,
  held: ReadonlySet<string>,
): Record<string, T | string> {
  const tail = detail[BLOCK_TAIL_DETAIL];
  if (typeof tail !== 'string') return { ...detail };
  const left = withoutHeldConfig(tail, held).body;
  const rest = Object.fromEntries(
    Object.entries(detail).filter(([key]) => key !== BLOCK_TAIL_DETAIL),
  );
  return left === '' ? rest : { ...rest, [BLOCK_TAIL_DETAIL]: left };
}

/**
 * Brings the open skipped cards of the batches that ship into `root`'s pull request in line with its new hold
 * card, inside the write that raises it: the guardrail paths the hold card now carries leave their config
 * section, and a card left with no skipped call and no path is resolved. Only the paths the hold card lists
 * (`hits`) leave; with `hits` null (the diff could not be read) nothing does. Cards of other pull requests stay
 * as they are.
 */
export function dropHeldConfigFromSkippedCards(
  w: WriteContext,
  root: BatchDto,
  hits: readonly { readonly path: string }[] | null,
): void {
  if (hits === null || hits.length === 0) return;
  const held = new Set(hits.map((hit) => hit.path));
  for (const item of listInbox(w.tx, { states: [InboxState.Open], projectId: root.projectId })) {
    if (item.kind !== InboxKind.Flag || item.detail?.[CONFIG_DETAIL] !== true) continue;
    const run = WorkstreamId.safeParse(item.detail[SKIPPED_DETAIL]);
    if (!run.success) continue;
    const row = getWorkstreamRow(w.tx, run.data);
    if (row.batchId === null) continue;
    if (holdRootOf(getBatch(w.tx, row.batchId)) !== root.id) continue;
    const edit = withoutHeldConfig(item.body, held);
    if (!edit.changed) continue;
    const trimmed = withoutHeldTail(item.detail, held);
    const detail = Object.fromEntries(
      Object.entries(trimmed).filter(([key]) => key !== CONFIG_DETAIL),
    );
    const listed = Array.isArray(item.detail['skipIds']) && item.detail['skipIds'].length > 0;
    // A card's block holds its calls, runnable or not; an older card only its heading.
    if (edit.config > 0) {
      rewordCard(w, item.id, edit.body, { detail: trimmed });
    } else if (edit.skips || listed || hasBlockRows(item.detail)) {
      rewordCard(w, item.id, edit.body, { detail });
    } else {
      const resolution: CardResolution = {
        by: '10db',
        reason: "The held pull request's card now carries the change.",
      };
      updateInboxItem(w, item.id, {
        state: InboxState.Resolved,
        detail: { ...detail, [CARD_RESOLUTION]: resolution },
      });
    }
  }
}
