import type { ScreenKind } from '@10db/contracts';
import {
  Delivery,
  PassNoticeKind,
  PassPreview,
  PassState,
  TASK_MESSAGE_MAX_CHARS,
  type PassDto,
  type PassId,
  type ProjectId,
  type PassTurnId,
  type TaskId,
} from '@10db/contracts';
import {
  clearPassNotice,
  countPreviewTurn,
  findPass,
  getPassPreview,
  getPassProgress,
  getPassTurn,
  getProject,
  isWholeProjectPass,
  getTask,
  insertPreviewMark,
  insertSystemNotice,
  listOpenPreviewMarks,
  mendPreviewMark,
  offerToAgent,
  openHolds,
  openPassTurn,
  passHoldingTask,
  setPassNotice,
  setPassPreview,
  setPreviewMarkCard,
  setPreviewMarkNotice,
  takeOffer,
  type WriteContext,
} from '@10db/db';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { withdrawCard } from '../inbox';
import { askMoveToCopy } from '../pass';
import { ShotOutcome } from './camera';
import { previewStep } from './preview-rule';

// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §8.2, §8.4, D19: what one
// load of a pass page's route means for the pass's preview, written in one write. A page whose turn
// broke the preview gets a mark and a thread notice offered with Send to Agent, never sent by itself;
// two broken turns running raise the Move to a Separate Copy card where copies are allowed; a clean
// turn mends the mark. A break no turn is named for is a header notice until a clean load.

/** The start of the thread notice on the page whose turn broke the preview. */
const PREVIEW_NOTICE = 'The preview of';

/** The id of the header's one notice that the preview is broken with no turn named. */
const UNNAMED_NOTICE_ID = 'preview';
/** The id of the header's one notice that nothing answers at the app's address. */
const NO_ANSWER_NOTICE_ID = 'preview-no-answer';

const MINUTE_MS = 60_000;

/** One load of a page's route, the viewports and themes of the capture taken together. */
export interface RouteLoad {
  readonly route: string;
  readonly outcome: ShotOutcome;
  /** The first overlay's text, for an `overlay`. */
  readonly overlayText: string | null;
  /** Why the document failed, for a `failed`. */
  readonly reason: string | null;
}

/** One shot of the route, as its load is judged. */
export type RouteShot = Omit<RouteLoad, 'route'> & { readonly cameraFailed: boolean };

/**
 * The route's loads as one: `no_answer` when any shot found nothing answering, else broken when any shot was (the first broken shot's words), else clean when
 * any shot was, else elsewhere. A shot the browser itself failed is left out; null when none is left.
 */
export function routeLoad(route: string, all: readonly RouteShot[]): RouteLoad | null {
  const shots = all
    .filter((s) => !s.cameraFailed)
    .map((s) => ({ outcome: s.outcome, overlayText: s.overlayText, reason: s.reason }));
  const down = shots.find((s) => s.outcome === ShotOutcome.NoAnswer);
  if (down) return { route, ...down };
  const broken = shots.find(
    (s) =>
      s.outcome === ShotOutcome.Overlay ||
      s.outcome === ShotOutcome.Failed ||
      s.outcome === ShotOutcome.NotFound,
  );
  if (broken) return { route, ...broken };
  const first = shots.find((s) => s.outcome === ShotOutcome.Clean) ?? shots[0];
  return first === undefined ? null : { route, ...first };
}

/** What the thread says of the break: what the overlay showed, or why the document did not load. */
function breakWords(load: RouteLoad): string {
  return load.outcome === ShotOutcome.Overlay
    ? `the dev server's error overlay says: ${load.overlayText ?? '(no text)'}`
    : `the page did not load (${load.reason ?? 'no reason given'})`;
}

/** What Send to Agent sends for the break, at most one message long. */
function previewOffer(load: RouteLoad, seq: number): string {
  const head = `The preview of ${load.route} broke after your turn ${String(seq)}: `;
  const foot = '\n\nFix it so the page loads again.';
  const words = breakWords(load);
  const room = TASK_MESSAGE_MAX_CHARS - head.length - foot.length;
  return `${head}${words.length <= room ? words : `${words.slice(0, room - 1)}…`}${foot}`;
}

export interface PreviewMarksDeps {
  readonly state: StateStore;
  readonly logger: Logger;
  /** Told when a load found nothing answering at a project with a preview command, to start it. */
  readonly onNoAnswer?: (projectId: ProjectId) => void;
}

/** The load the rule judges: a page's route after a turn, at its before or at its after. */
export interface JudgedLoad {
  readonly passId: PassId;
  readonly taskId: TaskId;
  readonly kind: ScreenKind;
  /** The turn a turn load followed; null for a before or an after. */
  readonly turnId: PassTurnId | null;
  readonly load: RouteLoad;
}

/** Opens the page's mark and offers it on the thread. */
function openMark(ctx: WriteContext, input: JudgedLoad & { readonly turnId: PassTurnId }): void {
  const seq = getPassTurn(ctx.tx, input.turnId).seq;
  const mark = insertPreviewMark(ctx, {
    passId: input.passId,
    taskId: input.taskId,
    turnId: input.turnId,
    route: input.load.route,
    overlay: input.load.outcome === ShotOutcome.Overlay ? input.load.overlayText : null,
  });
  const notice = insertSystemNotice(
    ctx,
    input.taskId,
    `${PREVIEW_NOTICE} \`${input.load.route}\` broke after turn ${String(seq)}: ${breakWords(input.load)}`,
  );
  offerToAgent(ctx, notice.id, previewOffer(input.load, seq));
  setPreviewMarkNotice(ctx, mark.id, notice.id);
}

/**
 * Keeps the header's one notice that nothing answers at the app's address: up while loads find
 * nothing there, gone at the first load that answers. True when nothing answered, so the load judges
 * nobody.
 */
function noAnswerNotice(ctx: WriteContext, pass: PassDto, down: boolean): boolean {
  const up = getPassProgress(ctx.tx, pass.id).notices.some((n) => n.id === NO_ANSWER_NOTICE_ID);
  if (!down) {
    if (up) clearPassNotice(ctx, pass.id, NO_ANSWER_NOTICE_ID);
    return false;
  }
  if (up) return true;
  const appUrl = getProject(ctx.tx, pass.projectId).appUrl ?? "the app's address";
  setPassNotice(ctx, pass.id, {
    id: NO_ANSWER_NOTICE_ID,
    kind: PassNoticeKind.Preview,
    text: `Nothing answers at ${appUrl}: its dev server isn't running, so no page is blamed and no picture is kept until it answers.`,
    sendable: false,
    cardId: null,
    at: ctx.now,
  });
  return true;
}

/**
 * Judges one load of a pass page's route and writes what it means: the pass's preview, the page's
 * mark, the Move card and the header's notice. A pass no longer open, or a task it no longer holds,
 * is left alone.
 */
export function judgePreview(deps: PreviewMarksDeps, input: JudgedLoad): void {
  // Set inside the write, read after it: an object, since a closure's assignment isn't narrowed.
  const wants: { preview: ProjectId | null } = { preview: null };
  deps.state.write((ctx) => {
    const pass = findPass(ctx.tx, input.passId);
    if (pass?.state !== PassState.Open) return;
    const task = getTask(ctx.tx, input.taskId);
    if (passHoldingTask(ctx.tx, task)?.id !== pass.id) return;
    const down = input.load.outcome === ShotOutcome.NoAnswer;
    // 10db runs this project's dev server itself: it is started, and the header says so instead.
    if (down && getProject(ctx.tx, pass.projectId).previewCommand !== null) {
      wants.preview = pass.projectId;
      return;
    }
    if (noAnswerNotice(ctx, pass, down)) return;
    const held = (taskId: TaskId) =>
      passHoldingTask(ctx.tx, getTask(ctx.tx, taskId))?.id === pass.id;
    const marks = listOpenPreviewMarks(ctx.tx, pass.id).filter((m) => held(m.taskId));
    const mark = marks.find((m) => m.taskId === task.id);
    const unnamed = getPassProgress(ctx.tx, pass.id).notices.some(
      (n) => n.id === UNNAMED_NOTICE_ID,
    );
    const halfWritten =
      openPassTurn(ctx.tx, task.id) !== undefined ||
      openHolds(ctx.tx, pass.id).some((h) => h.taskId !== task.id);
    const step = previewStep(
      {
        preview: getPassPreview(ctx.tx, pass.id),
        mark: mark === undefined ? null : { turns: mark.turns },
        otherMarks: marks.some((m) => m.taskId !== task.id),
        unnamed,
      },
      { kind: input.kind, outcome: input.load.outcome, halfWritten },
    );
    if (step.preview !== null) setPassPreview(ctx, pass.id, step.preview);
    switch (step.mark) {
      case 'none':
        break;
      case 'open':
        if (input.turnId !== null) openMark(ctx, { ...input, turnId: input.turnId });
        break;
      case 'count': {
        if (mark === undefined) break;
        countPreviewTurn(ctx, mark.id);
        const project = getProject(ctx.tx, pass.projectId);
        if (
          step.offerMove &&
          mark.cardId === null &&
          project.delivery === Delivery.PullRequest &&
          !isWholeProjectPass(ctx.tx, pass.id) &&
          task.workstreamId !== null
        ) {
          const asked = askMoveToCopy(ctx, {
            pass,
            taskId: task.id,
            workstreamId: task.workstreamId,
            cause: { route: mark.route },
          });
          // Only a card raised for the broken preview is the mark's, for its mend to withdraw.
          if (!asked.notNow && !asked.hazardCard) setPreviewMarkCard(ctx, mark.id, asked.inboxId);
        }
        break;
      }
      case 'mend': {
        if (mark === undefined) break;
        const mended = mendPreviewMark(ctx, mark.id);
        if (mended === null) break;
        if (mended.noticeId !== null) takeOffer(ctx, mended.noticeId);
        // Its Move to a Separate Copy card, if one waits, is moot once the preview loads again.
        if (mended.cardId !== null) withdrawCard(ctx, mended.cardId);
        deps.logger.info(
          {
            passId: pass.id,
            taskId: task.id,
            route: mended.route,
            minutesBroken: Math.round(
              (Date.parse(ctx.now) - Date.parse(mended.brokenAt)) / MINUTE_MS,
            ),
            turns: mended.turns,
          },
          'the preview mended',
        );
        break;
      }
    }
    switch (step.unnamed) {
      case 'keep':
        break;
      case 'set':
        setPassNotice(ctx, pass.id, {
          id: UNNAMED_NOTICE_ID,
          kind: PassNoticeKind.Preview,
          text: `The preview of \`${input.load.route}\` is broken and no turn is named: it was already broken before this turn. Last load: ${breakWords(input.load)}`,
          sendable: false,
          cardId: null,
          at: ctx.now,
        });
        break;
      case 'clear':
        clearPassNotice(ctx, pass.id, UNNAMED_NOTICE_ID);
        break;
    }
    if (step.preview === PassPreview.Broken && step.mark === 'open')
      deps.logger.info(
        { passId: pass.id, taskId: task.id, route: input.load.route },
        'a turn broke the preview',
      );
  });
  if (wants.preview !== null) deps.onNoAnswer?.(wants.preview);
}
