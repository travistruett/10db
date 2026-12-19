import {
  Approval,
  CARD_NO_PUSH,
  CARD_RESOLUTION,
  cardType,
  CardType,
  type BatchDto,
  type CardBrief,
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
  fitSentence,
  WHOLE_BODY,
  type InboxService,
} from '../inbox';
import type { Logger } from '../log';
import { defaultPrecedentKind, isStorableProgramKey, LIMITS, writtenConfig } from '../trust';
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

/** The card's title: a question when its answers run calls, a plain line when it only tells or lists settings. */
function skippedTitle(settingsOnly: boolean, calls: number, asks: boolean): string {
  if (settingsOnly) return 'A task changed settings files that run programs';
  const them = calls === 1 ? 'the call' : `the ${String(calls)} calls`;
  if (calls === 0) return 'Calls were skipped while you were away';
  return asks
    ? `Run ${them} skipped while you were away?`
    : `${calls === 1 ? 'A call was' : `${String(calls)} calls were`} skipped while you were away`;
}

/** What a skipped-calls card opens with. */
function skippedBrief(input: {
  readonly settingsOnly: boolean;
  readonly calls: number;
  readonly listsConfig: boolean;
  readonly asks: boolean;
}): CardBrief {
  const calls = `${String(input.calls)} ${input.calls === 1 ? 'call' : 'calls'}`;
  const settings = ' It also changed settings files, listed below.';
  if (input.settingsOnly)
    return {
      happened:
        'Files that run programs on this Mac were changed, and 10db skipped no calls. Dismiss only acknowledges this.',
      yours: 'Only you can say whether settings files that run programs stay as they are.',
      did: ['Listed the settings files the task changed.'],
      ifLeft: 'Stays here until the task is done. The files and permissions stay as they are.',
    };
  return {
    happened: fitSentence(
      input.asks
        ? `The task needed ${calls} that none of your rules covers, and nobody was there to say yes.${input.listsConfig ? settings : ''}`
        : `${calls} the task needed were skipped; Run These Now in its drawer runs them.`,
    ),
    yours:
      'Only you can allow a call outside your rules, so 10db skipped it rather than guess while you were away.',
    did: [`Skipped ${calls} and listed them below.`],
    ifLeft: "Stays here until the task is done. The skipped calls stay in the task's drawer.",
  };
}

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

/** The input fields that say where a call reaches, best first. */
const REACH_FIELDS = ['file_path', 'notebook_path', 'path', 'url', 'host'] as const;

/**
 * A call as its tool and the path or host it reaches. A tool without a deciding field is summarised as its name
 * and JSON input (`call-summary.ts`); the card keeps the name and that one field, and the task's drawer keeps
 * the whole call. The JSON may be cut, so the field is read from its text, not parsed.
 */
function withoutArguments(skip: SkippedActionDto): string {
  const text = skip.summary;
  const rest = text.startsWith(`${skip.toolName} `)
    ? text.slice(skip.toolName.length + 1).trimStart()
    : null;
  if (rest === null || !(rest.startsWith('{') || rest.startsWith('['))) return text;
  for (const field of REACH_FIELDS) {
    const found = new RegExp(`"${field}":\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(rest)?.[1];
    if (found === undefined) continue;
    let value = found;
    try {
      // The text is a JSON string literal's body: unescape it as JSON does.
      const parsed: unknown = JSON.parse(`"${found}"`);
      if (typeof parsed === 'string') value = parsed;
    } catch {
      // Cut mid-escape: the raw text still names the place.
    }
    return `${skip.toolName} ${value}`;
  }
  return skip.toolName;
}

const named = (skip: SkippedActionDto): string =>
  oneLine(skip.kind === SkipKind.Host ? `reach ${skip.summary}` : withoutArguments(skip));

/** A card body with the eval suites the run's change touched closing it. */
function withEvals(db: DbReader, workstreamId: WorkstreamId, body: string): string {
  return [body, ...coverageSection(coverageLinesOf(db, workstreamId))].join('\n');
}

/** The item's body, every row shown. `config` is null when the run's changed paths couldn't be read. */
export function skippedBody(
  skips: readonly SkippedActionDto[],
  config: readonly string[] | null,
): string {
  const skipped = skips.filter((s) => s.kind !== SkipKind.Question);
  const approvable = skipped.filter((s) => s.approval !== Approval.None);
  const not = skipped.filter((s) => s.approval === Approval.None);
  const lines: string[] = [];
  if (approvable.length > 0) {
    const n = approvable.length;
    lines.push(
      `10db skipped ${String(n)} ${n === 1 ? 'call' : 'calls'} this task would have needed you for:`,
    );
    for (const s of approvable)
      lines.push(`- ${named(s)} (${s.limit === null ? oneLine(s.reason) : LIMITS[s.limit].label})`);
  }
  if (not.length > 0) {
    lines.push('', 'Skipped, and not something a follow-up can run:');
    for (const s of not) lines.push(`- ${named(s)}: ${clearedBy(s.kind)}`);
  }
  if (config === null) lines.push('', "10db couldn't read which config files this task changed.");
  else if (config.length > 0) {
    lines.push(
      '',
      'Settings files this task changed, which run programs on your machine once they are in place:',
    );
    for (const path of config) lines.push(`- ${oneLine(path)}`);
  }
  return lines.join('\n').replace(/^\n+/, '');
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
    // The builder answers for every call to run and config file listed, so such a listing is kept whole.
    const approves = skipIds.length > 0 || listsConfig;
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
      rewordCard(
        ctx,
        failed.id,
        `${failed.body}\n\n${withEvals(ctx.tx, workstreamId, skippedBody(skips, written))}`,
        {
          // Closing itself adds to the card; the builder can still dismiss a notice they have read.
          options: [
            ...failed.options.filter(
              (o) => o.label !== DISMISS.label && o.label !== ROUTINE_OPTION.label,
            ),
            ...(skipIds.length === 0
              ? []
              : runOptions(
                  skips,
                  followUpStart(sourceStateOf(ctx.tx, workstreamId)).kind === 'wait',
                )),
            DISMISS,
          ],
          detail: {
            ...failed.detail,
            [SKIPPED_DETAIL]: workstreamId,
            skipIds,
            ...(approves ? { [WHOLE_BODY]: true } : {}),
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
    const card = {
      projectId: row.projectId,
      workstreamId: null,
      urgency: Urgency.Normal,
      title: skippedTitle(settingsOnly, skipIds.length, asks),
      body: withEvals(
        ctx.tx,
        workstreamId,
        settingsOnly ? `${SETTINGS_ONLY_LEAD}\n\n${listing}` : listing,
      ),
      recommendation: null,
      brief: skippedBrief({
        settingsOnly,
        calls: skipIds.length,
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
    // The detail is JSON read back from the database: a boundary, so parse it.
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
    // The detail is JSON read back from the database: a boundary, so parse it.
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
      ? `${sourceTask.title.slice(0, SOURCE_TITLE_MAX)}…`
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
    const detail = Object.fromEntries(
      Object.entries(item.detail).filter(([key]) => key !== CONFIG_DETAIL),
    );
    const listed = Array.isArray(item.detail['skipIds']) && item.detail['skipIds'].length > 0;
    if (edit.config > 0) {
      rewordCard(w, item.id, edit.body);
    } else if (edit.skips || listed) {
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
