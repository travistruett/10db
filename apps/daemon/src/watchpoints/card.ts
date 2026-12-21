import {
  Answerer,
  CARD_RESOLUTION,
  InboxAnswerRefused,
  InboxKind,
  InboxState,
  isUnchangedStarter,
  KnowledgeScope,
  SourceKind,
  Urgency,
  clipText,
  withBrief,
  WatchpointChoice,
  WatchpointCardDetail,
  WatchpointLoudness,
  ReviewerVerdict,
  WatchpointReadVerdict,
  type BatchId,
  type CardBrief,
  type CardResolution,
  type InboxAnswer,
  type InboxItemDto,
  type InboxOption,
  type ProjectId,
  type ReviewerAnswer,
  type TaskId,
  type WatchpointDetail,
  type WatchpointHit,
  type WorkstreamId,
} from '@10db/contracts';
import {
  answeredItemsForWorkstream,
  BUILDER_HANDLE,
  getBatch,
  getTask,
  getWorkstreamRow,
  insertDecision,
  insertInboxItem,
  insertSource,
  insertWatchpointFollowUp,
  listEvidence,
  openItemsForWorkstream,
  updateInboxItem,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { CardTier, fitSentence, fitTitle, postNotice } from '../inbox';
import { quotedWords } from '../knowledge';
import { finishedWarnings, newestWatchpointRow, warningsOnHits } from './notes';
import { holdingHits, holdsMerge } from './read';
import { raiseReadDisagreement } from './read-disagreement-card';

const hitsAt = (detail: WatchpointDetail | null, loudness: WatchpointLoudness): WatchpointHit[] =>
  detail?.hits.filter((h) => h.watchpoint.loudness === loudness) ?? [];

/** The Ask hits the judge read as clean while its read acts: they are a notice, not a card, and hold nothing. */
function cleanReadHits(detail: WatchpointDetail | null): WatchpointHit[] {
  return (
    detail?.hits.filter((hit) => {
      if (hit.watchpoint.loudness !== WatchpointLoudness.Ask) return false;
      const read = detail.reads?.find((r) => r.key === hit.watchpoint.key);
      return read?.acted === true && read.verdict === WatchpointReadVerdict.Clean;
    }) ?? []
  );
}

/** A Review hit's reviewer answer, when one was taken. */
const reviewOf = (
  detail: WatchpointDetail | null,
  hit: WatchpointHit,
): ReviewerAnswer | undefined =>
  hit.watchpoint.loudness === WatchpointLoudness.Review
    ? detail?.reviews?.find((r) => r.key === hit.watchpoint.key)
    : undefined;

/** The Review hits a fresh reviewer cleared: a notice with its reason, no card. */
function reviewerClearedHits(detail: WatchpointDetail | null): WatchpointHit[] {
  return (
    detail?.hits.filter((hit) => reviewOf(detail, hit)?.verdict === ReviewerVerdict.Clean) ?? []
  );
}

/**
 * The Review hits that go to the builder as an Ask hit does: the reviewer doubted, found a one-way door or could not
 * answer, or no reviewer answered at all (a reading that never asked one fails closed).
 */
function reviewerPassedHits(detail: WatchpointDetail | null): WatchpointHit[] {
  return (
    detail?.hits.filter(
      (hit) =>
        hit.watchpoint.loudness === WatchpointLoudness.Review &&
        reviewOf(detail, hit)?.verdict !== ReviewerVerdict.Clean,
    ) ?? []
  );
}

/** What the reviewer said of a hit, for a card or a notice: its verdict in words, its reason and its notes. */
function reviewerWords(answer: ReviewerAnswer | undefined): string {
  if (answer === undefined) return 'No reviewer answered, so this is asked of you.';
  const lead = {
    [ReviewerVerdict.Clean]: 'Reviewer: clean.',
    [ReviewerVerdict.Doubt]: 'Reviewer is not sure.',
    [ReviewerVerdict.OneWayDoor]: 'Reviewer found a one-way door.',
    [ReviewerVerdict.Unavailable]: "The reviewer couldn't answer:",
  }[answer.verdict];
  return [`${lead} ${answer.reason}`, ...(answer.notes === undefined ? [] : [answer.notes])].join(
    '\n',
  );
}

const labelsOf = (hits: readonly WatchpointHit[]): string =>
  hits.map((h) => h.watchpoint.label).join(', ');

/** Why a review must follow a run whose change hit a watchpoint set to ask; null when none did. */
export function watchpointReviewReason(detail: WatchpointDetail | null): string | null {
  const asks = [...hitsAt(detail, WatchpointLoudness.Ask), ...reviewerPassedHits(detail)];
  return asks.length === 0 ? null : `a watchpoint asks for you: ${labelsOf(asks)}`;
}

/**
 * Where a run's change lands when the landing can be held: the root batch of its pull request, the pull request's URL
 * once it is open, and the titles of the other tasks whose Look cards wait for the same pull request.
 */
export interface HeldLanding {
  readonly batchId: BatchId;
  readonly prUrl: string | null;
  readonly alsoWaiting: readonly string[];
}

/** What a Look card's body says when the landing is a pass's pull request or a local copy, which are not held yet. */
const CANT_HOLD = "This landing can't be held yet, so the change may already be merged.";
/** Said on a held card before its pull request is open, so Send Back is not answered expecting a pull request to close. */
const NO_PULL_REQUEST_YET =
  'The pull request is not open yet. The ship opens it held, and this card comes back with its link; Send Back now only files the task, and answering again files another.';
const UNREADABLE_DIFF =
  "10db could not read this whole diff, so it can't approve it. Merge the pull request on GitHub, or send it back.";
const ONLY_BUILDER_MERGES = 'Only the builder can release the hold on this pull request';

/**
 * Tells the builder what a run's reading hit, inside the write that records it. Ask hits raise the workstream's one
 * Look card (a second reading updates it), and so do hits that hold the pull request when the landing can be held
 * (`landing`); show hits post one notice. The run never waits on either.
 */
export function announceWatchpointReading(
  ctx: WriteContext,
  input: {
    workstreamId: WorkstreamId;
    projectId: ProjectId;
    taskId: TaskId;
    taskTitle: string;
    detail: WatchpointDetail | null;
    landing: HeldLanding | null;
  },
): void {
  // A reading comes while review rounds may remain, so a reviewer's warning is sent back to the lane instead
  // (`raiseWarnedLookCard` is the card for one the rounds could not send back).
  raiseLookCard(ctx, { ...input, warnings: new Map() });
  if (hitsAt(input.detail, WatchpointLoudness.Ask).length > 0)
    raiseReadDisagreement(ctx, input.projectId);
  // A clean read of an Ask hit is told as a Show hit is, with no card: the judge read it and found nothing.
  const shows = [
    ...hitsAt(input.detail, WatchpointLoudness.Show),
    ...cleanReadHits(input.detail),
    ...reviewerClearedHits(input.detail),
  ];
  if (shows.length > 0)
    postNotice(ctx, {
      tier: CardTier.Notice,
      projectId: input.projectId,
      taskId: input.taskId,
      key: `watchpoint:${input.workstreamId}`,
      tone: 'info',
      line: `${input.taskTitle} touched ${labelsOf(shows)}`,
      body: shows
        .map((h) => {
          const cleared = reviewOf(input.detail, h);
          return `${h.watchpoint.label}: ${h.files.map((f) => f.path).join(', ')}${cleared === undefined ? '' : `\n${reviewerWords(cleared)}`}`;
        })
        .join('\n'),
    });
}

/**
 * The one Look card for a reviewer's warning on a watched file that review rounds did not send back: the review that
 * gave it was at the round limit, so the work ships and the builder is told, the card leading with the warning. It
 * reads the run's newest reading, so it names the files that reading hit; a warning on any other file, or a step that
 * warned of nothing, raises nothing.
 */
export function raiseWarnedLookCard(
  ctx: WriteContext,
  input: {
    workstreamId: WorkstreamId;
    projectId: ProjectId;
    taskTitle: string;
    landing: HeldLanding | null;
    /** What the step that was at the limit found wrong, per file. */
    warnings: ReadonlyMap<string, string>;
  },
): void {
  const detail = newestWatchpointRow(listEvidence(ctx.tx, input.workstreamId))?.detail ?? null;
  const warnings = warningsOnHits(input.warnings, detail);
  if (detail !== null && warnings.size > 0) raiseLookCard(ctx, { ...input, detail, warnings });
}

/**
 * The watchpoints the builder already answered a Look card of the workstream about: a later reading of the same
 * run doesn't ask again. A card 10db withdrew has no answer, so a change that comes back is asked about again.
 */
function lookedAt(db: DbReader, workstreamId: WorkstreamId): Set<string> {
  const keys = new Set<string>();
  for (const card of answeredItemsForWorkstream(db, workstreamId, InboxKind.Watchpoint)) {
    if (!card.answer) continue;
    const detail = WatchpointCardDetail.safeParse(card.detail);
    if (detail.success) for (const w of detail.data.watchpoints) keys.add(w.key);
  }
  return keys;
}

/**
 * Whether a hit that holds a pull request was released by the builder: a Look card of the workstream answered by the
 * builder with Merge, whose entry for the watchpoint carries the hit's hash. A hit with no hash (its diff could not be
 * read in full) is released by nothing here.
 */
export function mergeApproval(
  db: DbReader,
  workstreamId: WorkstreamId,
): (hit: WatchpointHit) => boolean {
  const approved = new Set<string>();
  for (const card of answeredItemsForWorkstream(db, workstreamId, InboxKind.Watchpoint)) {
    if (card.answer?.choice !== WatchpointChoice.Merge) continue;
    // An answer stored before answers named who gave them has no answerer, and was the builder's.
    if (card.answer.answerer !== undefined && card.answer.answerer !== Answerer.Builder) continue;
    const detail = WatchpointCardDetail.safeParse(card.detail);
    if (!detail.success) continue;
    for (const w of detail.data.watchpoints)
      if (w.hash !== undefined) approved.add(JSON.stringify([w.key, w.hash]));
  }
  return (hit) =>
    hit.hash !== undefined && approved.has(JSON.stringify([hit.watchpoint.key, hit.hash]));
}

/** A later reading with nothing to ask about closes the card the earlier one left, as 10db's own withdrawal. */
function withdrawLiveCard(
  ctx: WriteContext,
  workstreamId: WorkstreamId,
  reason = 'The change no longer touches it.',
): void {
  const live = openItemsForWorkstream(ctx.tx, workstreamId).find(
    (item) => item.kind === InboxKind.Watchpoint && item.state === InboxState.Open,
  );
  if (live === undefined) return;
  const resolution: CardResolution = { by: '10db', reason };
  updateInboxItem(ctx, live.id, {
    state: InboxState.Resolved,
    detail: { ...live.detail, [CARD_RESOLUTION]: resolution },
  });
}

/** The most the reviewer's warnings a card's body leads with; the rest are on the diff. */
const WARNINGS_SHOWN = 3;

/** The reviewer's warnings on the files the card names, as the lines the body leads with; none when it found none. */
function warningWords(
  hits: readonly WatchpointHit[],
  warnings: ReadonlyMap<string, string>,
): string | null {
  const found = [...new Set(hits.flatMap((h) => h.files.map((f) => f.path)))].flatMap((path) => {
    const note = warnings.get(path);
    return note === undefined ? [] : [`${path}: ${note}`];
  });
  if (found.length === 0) return null;
  const more = found.length - WARNINGS_SHOWN;
  return [
    'Reviewer found a problem:',
    ...found.slice(0, WARNINGS_SHOWN),
    ...(more > 0 ? [`and ${String(more)} more in the diff`] : []),
  ].join('\n');
}

/** The watchpoints a title names: the first label, cut, and how many more there are. */
function watched(hits: readonly WatchpointHit[]): string {
  const [first, ...more] = hits;
  const label = `“${clipText(first?.watchpoint.label ?? 'a watchpoint', 30)}”`;
  return more.length === 0 ? label : `${label} and ${String(more.length)} more`;
}

/**
 * Gives the workstream its one Look card for a reading, or updates the one it has, or closes it when the reading
 * leaves nothing to look at (a skipped reading closes nothing: it says nothing about the change). The hits it names
 * are the Ask hits not looked at, and the hits that hold the pull request (`landing`) not released by a Merge for
 * their diff. A card with a holding hit carries `held` and offers Merge and Send Back; any other offers Looks Right
 * and Send Back, and says so when a Hold hit has no landing that can be held.
 */
export function raiseLookCard(
  ctx: WriteContext,
  input: {
    workstreamId: WorkstreamId;
    projectId: ProjectId;
    taskTitle: string;
    detail: WatchpointDetail | null;
    landing: HeldLanding | null;
    /**
     * The reviewer's warnings the card leads with, per file. A reading made while review rounds can still send the
     * work back gives none; left out, they are what the workstream's finished Review and QA steps found, so a card
     * refreshed after the work shipped keeps its lead.
     */
    warnings?: ReadonlyMap<string, string>;
  },
): void {
  const { detail, landing } = input;
  const warnings =
    input.warnings ?? finishedWarnings(getWorkstreamRow(ctx.tx, input.workstreamId).steps);
  const looked = lookedAt(ctx.tx, input.workstreamId);
  const merged = mergeApproval(ctx.tx, input.workstreamId);
  const holding = new Map(
    (landing === null || detail === null ? [] : holdingHits(detail)).map((h) => [
      h.watchpoint.key,
      h,
    ]),
  );
  const cleared = new Set(
    [...cleanReadHits(detail), ...reviewerClearedHits(detail)].map((h) => h.watchpoint.key),
  );
  const hits = (detail?.hits ?? []).filter(
    (h) =>
      // A reviewer's warning on a file a Show watchpoint matched is worth a card the watchpoint alone is not.
      (h.watchpoint.loudness !== WatchpointLoudness.Show ||
        h.files.some((f) => warnings.has(f.path))) &&
      !cleared.has(h.watchpoint.key) &&
      (holding.has(h.watchpoint.key) ? !merged(h) : !looked.has(h.watchpoint.key)),
  );
  if (hits.length === 0) {
    if (detail?.skipped === null)
      withdrawLiveCard(
        ctx,
        input.workstreamId,
        reviewerClearedHits(detail).length > 0 ? 'A reviewer cleared the new change.' : undefined,
      );
    return;
  }
  const held = landing !== null && hits.some((h) => holding.has(h.watchpoint.key));
  const watchpoints = hits.map((h) => {
    const read = detail?.reads?.find((r) => r.key === h.watchpoint.key);
    const verdict = !holding.has(h.watchpoint.key)
      ? undefined
      : h.watchpoint.loudness === WatchpointLoudness.Hold
        ? WatchpointReadVerdict.Hold
        : read?.verdict;
    const review = reviewOf(detail, h);
    return {
      key: h.watchpoint.key,
      label: h.watchpoint.label,
      ...(verdict === undefined ? {} : { verdict }),
      ...(review === undefined
        ? {}
        : {
            review: {
              verdict: review.verdict,
              reason: review.reason,
              ...(review.notes === undefined ? {} : { notes: review.notes }),
            },
          }),
      ...(h.hash === undefined ? {} : { hash: h.hash }),
    };
  });
  const cardDetail = {
    watchpoints,
    ...(held ? { held: { batchId: landing.batchId, prUrl: landing.prUrl } } : {}),
  };
  const options: InboxOption[] = held
    ? [
        {
          label: WatchpointChoice.Merge,
          description:
            'Lets the pull request merge as planned, for exactly the changes you were shown.',
        },
        {
          label: WatchpointChoice.SendBack,
          description: 'Closes the pull request and files a task with your note.',
        },
      ]
    : [
        {
          label: WatchpointChoice.LooksRight,
          description:
            "Records that the change is right. Later readings of this run don't ask again.",
        },
        { label: WatchpointChoice.SendBack, description: 'Files a task with your note.' },
      ];
  const warned = warningWords(hits, warnings);
  const touched = lookBody(hits, held ? landing : null, {
    unreadable: held && hits.some((h) => holding.has(h.watchpoint.key) && h.hash === undefined),
    cantHold:
      landing === null && hits.some((h) => h.watchpoint.loudness === WatchpointLoudness.Hold),
  });
  const reviewed = hits
    .filter((h) => h.watchpoint.loudness === WatchpointLoudness.Review)
    .map((h) => `${h.watchpoint.label}: ${reviewerWords(reviewOf(detail, h))}`);
  const reviewerLead = reviewed.length === 0 ? null : reviewed.join('\n\n');
  const body = [warned, reviewerLead, touched].filter((part) => part !== null).join('\n\n');
  const title = fitTitle(
    held ? `A change touches ${watched(hits)}. Let it merge?` : `A change touches ${watched(hits)}`,
  );
  const brief: CardBrief = {
    happened: fitSentence(
      held
        ? "A task's change hit a watchpoint that holds its pull request until you answer."
        : warned === null
          ? "A task's change touched files a watchpoint asks you to look at."
          : 'A reviewer found a problem in files a watchpoint asks you to look at.',
    ),
    yours:
      'A watchpoint marks what you asked to see before it goes on, so only you can say whether the change is right.',
    did: [
      'Read the change against your watchpoints.',
      ...(reviewed.length === 0 ? [] : ['A reviewer read it too.']),
    ],
    ifLeft: held
      ? 'The pull request stays held until you answer.'
      : 'The task goes on without you, and this card stays until you answer.',
  };
  const urgency = warned === null ? Urgency.Normal : Urgency.High;
  const live = openItemsForWorkstream(ctx.tx, input.workstreamId).find(
    (item) => item.kind === InboxKind.Watchpoint && item.state === InboxState.Open,
  );
  if (live) {
    updateInboxItem(ctx, live.id, {
      title,
      body,
      options,
      urgency,
      detail: withBrief(cardDetail, brief, options),
    });
    return;
  }
  insertInboxItem(ctx, {
    projectId: input.projectId,
    kind: InboxKind.Watchpoint,
    title,
    body,
    options,
    recommendation: null,
    category: 'product',
    urgency,
    detail: withBrief(cardDetail, brief, options),
    foldKey: null,
    targets: [{ workstreamId: input.workstreamId, sessionId: null }],
  });
}

/**
 * The sentence for a change that touched watchpoints that don't hold the pull request: a starter the builder never
 * edited is 10db's check, and only a watchpoint the builder wrote or edited is something they asked for.
 */
function touchedWords(hits: readonly WatchpointHit[]): string {
  const starters = hits.filter((h) => isUnchangedStarter(h.watchpoint));
  const asked = hits.filter((h) => !isUnchangedStarter(h.watchpoint));
  const sentences = [
    ...(starters.length === 0
      ? []
      : [
          `The change touched ${labelsOf(starters)}, which ${starters.length === 1 ? 'is' : 'are'} 10db's starter ${starters.length === 1 ? 'check' : 'checks'}.`,
        ]),
    ...(asked.length === 0
      ? []
      : [
          `${starters.length === 0 ? 'The change touched' : 'It also touched'} ${labelsOf(asked)}, which you asked to look at yourself.`,
        ]),
  ];
  return sentences.join(' ');
}

/** What a Look card says: what the change touched and, on a held card, what each answer does to the pull request. */
function lookBody(
  hits: readonly WatchpointHit[],
  landing: HeldLanding | null,
  says: { readonly unreadable: boolean; readonly cantHold: boolean },
): string {
  if (landing === null) {
    const touched = touchedWords(hits);
    return says.cantHold ? `${touched}\n\n${CANT_HOLD}` : touched;
  }
  const others =
    landing.alsoWaiting.length === 0
      ? ''
      : `\n\nAlso waiting in this pull request: ${landing.alsoWaiting.join(', ')}. Send Back closes it for them too.`;
  const parts = [
    `The change touched ${labelsOf(hits)}, which holds its pull request until you answer.`,
    landing.prUrl === null ? NO_PULL_REQUEST_YET : `Pull request: ${landing.prUrl}`,
    says.unreadable
      ? UNREADABLE_DIFF
      : 'Merge approves exactly the changes to these files that you were shown and lets the pull request merge as planned. A later change to them asks again. Send Back closes the pull request and files a task with your note.',
  ];
  return `${parts.join('\n\n')}${others}`;
}

/** What the shipper must do once the answer to a held card is committed; `rootId` names the pull request's root batch. */
export const WatchpointHoldAction = { Arm: 'arm', Close: 'close' } as const;
export type WatchpointHoldAction = (typeof WatchpointHoldAction)[keyof typeof WatchpointHoldAction];

export type WatchpointHoldEffect =
  | {
      readonly action: typeof WatchpointHoldAction.Arm;
      readonly rootId: BatchId;
      /** The pull request's URL when it is open; null before the ship opens it, which then arms it. */
      readonly prUrl: string | null;
    }
  | {
      readonly action: typeof WatchpointHoldAction.Close;
      readonly rootId: BatchId;
      readonly prUrl: string;
    };

/**
 * Acts on the answer to a Look card inside the write that closes it. Looks right records the builder's verdict as a
 * project decision, with the card as its source and their note as its rationale, so later briefs know the change was
 * looked at and why it was fine. Send back files one Ready follow-up task for the watchpoints the card named, holding
 * the builder's note. On a card that holds a pull request, Merge is the release itself (the answered card is what the
 * hold reads), and is the builder's alone: it is refused from any other answerer, and for a diff 10db could not read
 * in full; Send Back also names the pull request in the task. `answerer` names who answered: a Looks Right from an
 * agent is recorded as the agent's decision, not the builder's. What the shipper does once the write commits is
 * returned: arm the pull request after Merge, close it after Send Back.
 */
export function applyWatchpointAnswer(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: Pick<InboxAnswer, 'choice' | 'note'>,
  answerer: Answerer,
): WatchpointHoldEffect | undefined {
  const target = item.targets[0];
  if (!target) return undefined;
  const detail = WatchpointCardDetail.safeParse(item.detail);
  const labels = detail.success ? detail.data.watchpoints.map((w) => w.label) : [];
  const held = detail.success ? detail.data.held : undefined;
  const taskId = getWorkstreamRow(ctx.tx, target.workstreamId).taskId;
  const note = (answer.note ?? '').trim();
  if (answer.choice === WatchpointChoice.Merge) {
    if (held === undefined || !detail.success) return undefined;
    if (answerer !== Answerer.Builder) throw new InboxAnswerRefused(ONLY_BUILDER_MERGES);
    const unreadable = detail.data.watchpoints.some(
      (w) => w.verdict !== undefined && holdsMerge(w.verdict) && w.hash === undefined,
    );
    if (unreadable) throw new InboxAnswerRefused(UNREADABLE_DIFF);
    return {
      action: WatchpointHoldAction.Arm,
      rootId: held.batchId,
      prUrl: getBatch(ctx.tx, held.batchId).prUrl,
    };
  }
  if (answer.choice === WatchpointChoice.SendBack) {
    const root = held === undefined ? null : getBatch(ctx.tx, held.batchId);
    const prUrl = root?.prUrl ?? null;
    insertWatchpointFollowUp(ctx, taskId, {
      watchpoints: labels,
      note,
      ...(root === null || prUrl === null
        ? {}
        : { pullRequest: { url: prUrl, branch: root.branch } }),
    });
    return root === null || prUrl === null
      ? undefined
      : { action: WatchpointHoldAction.Close, rootId: root.id, prUrl };
  }
  if (answer.choice !== WatchpointChoice.LooksRight) return undefined;
  // A task's title can be an agent's words, so the decision, which is the builder's, quotes it.
  const task = quotedWords(getTask(ctx.tx, taskId).title, 120);
  insertDecision(ctx, {
    projectId: item.projectId,
    scope: KnowledgeScope.Project,
    area: null,
    question:
      labels.length === 0
        ? `Did the changes in ${task} look right?`
        : `Did the changes to ${labels.join(', ')} in ${task} look right?`,
    choice: 'Looks right',
    rationale: note === '' ? 'Looked at in the Inbox' : note,
    // An agent's answer is its own decision, and `watchpointReadAgreement` leaves its card out of the score.
    decidedBy: answerer === Answerer.Builder ? BUILDER_HANDLE : answerer,
    sourceId: insertSource(ctx, SourceKind.InboxAnswer, { inboxId: item.id }),
  });
  return undefined;
}
