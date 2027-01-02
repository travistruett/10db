import {
  ACCOUNT_CARD_DETAIL,
  briefOf,
  CARD_CLOSES_ITSELF,
  GUARDRAIL_DIFF_DETAIL,
  OPEN_INTEGRATIONS_DETAIL,
  AccountCardDetail,
  AccountProblem,
  InboxKind,
  isAssumedQuestion,
  isParkChoice,
  PROPOSAL_ATTACH_FILES,
  PROPOSAL_ATTACH_TASK_DETAIL,
  readRetryNote,
  RECOMMENDATION_REASON_DETAIL,
  TaskId,
  UNSANDBOXED_DETAIL,
  type DecisionRecording,
  type InboxItemDto,
  andList,
} from '@10db/contracts';
import { Badge, Button, Code, Group, Kbd, Radio, Stack, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { Link } from '@tanstack/react-router';
import { Fragment, useContext, useState, type ReactNode, type RefObject } from 'react';
import { z } from 'zod';
import { CodeSpans } from '../../shell/code-spans';
import { ShowAllFold } from '../../shell/show-all-fold';
import { ExternalLink } from '../board/pull-request-link';
import { TaskAttachments } from '../board/task-attachments';
import { blockRowsOf, CallBlock } from './call-block';
import { CardCall } from './card-call';
import { StepLogLink, useBatchActions } from './batch-card-actions';
import { CardOpensLink, cardOpens } from './card-opens-link';
import { WAITING_TASK_ANSWERS, waitingTasksOf } from './waiting-tasks';
import { cardCallOf, CardReasonRows, hasConsequence, hasReasonRows } from './card-reason';
import { APPROVED_TEXT } from './code-surface';
import { CommandBlock } from './command-block';
import { GuardrailDiffBlock } from './guardrail-diff-block';
import { SkippedCallsFold, skippedCallsOf } from './skipped-calls-fold';
import { AcceptanceCard } from './acceptance-card';
import { WatchpointCard } from './watchpoint-card';
import { FeedbackCard } from './feedback-card';
import { CheckCard } from './check-card';
import { PlanCard } from './plan-card';
import { isPrecedentCard, PrecedentCard } from './precedent-card';
import { FullReview } from '../review/review-findings';
import {
  listsFindings,
  ReviewRejection,
  reviewRejection,
  saysWhy,
} from '../review/review-rejection';
import { HookApprovalDetails, hookReview, useNoHookPicked } from './hook-approval';
import { McpApprovalDetails, mcpReview } from './mcp-approval';
import { AskSomeonePopover } from './ask-someone';
import {
  CardActions,
  CardLinkButton,
  KeyHint,
  type BarMore,
  type NoteHandle,
} from './card-actions';
import { startingNote } from './card-answer';
import { CardAskSlot } from './card-ask-slot';
import { marks } from './card-brief';
import { CardDetails, YoursLine } from './card-details';
import { FailedCheck, failedCheckOf } from './card-failure';
import { CardSection, Quoted } from './card-section';
import { bodyAfter, cardSentence, repeatsTitle } from './card-sentence';
import { CardSource } from './card-source';
import { CardHeader } from './card-header';
import { decisionLine } from './decision-line';
import { CardSurface } from './card-surface';
import classes from './inbox-card.module.css';
import { KIND_ICONS } from './kind-icons';
import { optionLabel } from './permission-labels';
import { landedCard, usePrincipleOf } from './principle-card';
import { PROJECT_DECISION, RecordDecision } from './record-decision';
import { whyYou } from './why-you';
import { PRINCIPLE_KIND_LABELS } from '../knowledge/knowledge-labels';
import { SettingsSectionKey } from '../settings/sections';
import { usePeople } from '../../daemon/people';
import { useProjects } from '../../daemon/queries';
import { useProjectIntegrations } from '../../daemon/sign-in-queries';
import { useOpenSessionNotice } from '../sessions/open-session';
import { useTaskSession } from '../../daemon/task-session-queries';
import { SessionSource, useSessionOfCard, useTaskOfCard } from './session-card-link';
import { SlackPreview } from './slack-preview';
import {
  AskSuggested,
  ComposedMessage,
  RouteLineRow,
  SendInsteadLink,
  SentNotice,
  suggestedPerson,
} from './stakeholder-extras';
import { copyRecipients, StakeholderMode, stakeholderMode } from './route-line';
import { SettingsLink } from '../settings/settings-link';
import { DictationProject } from '../../conversation/dictated-field';

export interface InboxCardProps {
  readonly item: InboxItemDto;
  /** How many identical flags the row stands for; 1 for any other card. */
  readonly count: number;
  readonly selected: boolean;
  readonly choice: string | null;
  readonly note: string;
  /** How a question's answer is recorded as a decision; null records nothing. Used on the open card only. */
  readonly recording: DecisionRecording | null;
  readonly error: string | null;
  readonly pending: boolean;
  readonly noteRef: RefObject<NoteHandle | null>;
  readonly onChoose: (choice: string) => void;
  readonly onNote: (note: string) => void;
  readonly onRecord: (recording: DecisionRecording | null) => void;
  /** What the builder typed for sending a check card back; kept while another card is open. */
  readonly sendBackNote: string;
  readonly onSendBackNote: (note: string) => void;
  /** A check or plan card found it was answered elsewhere. */
  readonly onAnsweredElsewhere?: () => void;
  readonly onSubmit: () => void;
  /** Dismisses the row's flags; only offered for a flag with no options. */
  readonly onDismiss: () => void;
  /** Whether the card draws its own border; false in the Inbox's content area, which frames it. */
  readonly framed?: boolean;
  /** The card is drawn inside its own task, so it does not name the task or the project again. */
  readonly inTask?: boolean;
  /** What the Inbox adds under the card's body, such as a question's last messages. */
  readonly context?: ReactNode;
  /** Whether the Inbox's keys answer the card, so each option shows its digit and Send its Enter. */
  readonly shortcuts?: boolean;
  /** Whether the builder chose Answer Myself on a drafted question, which swaps the preview for the options. */
  readonly answeringMyself?: boolean;
  readonly onAnswerMyself?: (value: boolean) => void;
}

/** Card text is untrusted (agent and tool output): it is only ever rendered as text. */
export function CardBody({
  item,
  withDiff = true,
  fold = BODY_FOLD_PX,
}: {
  readonly item: InboxItemDto;
  /** Whether a guardrail flag's diff follows the words; false where the card draws it elsewhere. */
  readonly withDiff?: boolean;
  /** How much of a long body shows before the rest folds. */
  readonly fold?: number;
}) {
  // A chat's command outside the sandbox is its summary, in a block of its own above what Claude says and
  // 10db's warning, so no line of the command reads as either.
  const command = item.detail?.['summary'];
  if (
    item.kind === InboxKind.Permission &&
    item.detail?.[UNSANDBOXED_DETAIL] === true &&
    typeof command === 'string'
  ) {
    return (
      <Stack gap="xs">
        <CommandBlock command={command} />
        {hasReasonRows(item) ? (
          <CardReasonRows item={item} />
        ) : item.body === '' ? null : (
          <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {item.body}
          </Text>
        )}
      </Stack>
    );
  }
  if (cardCallOf(item) !== null) {
    if (item.body === '' && !hasReasonRows(item)) return null;
    return (
      <Stack gap="xs">
        <CardCall item={item} />
        <CardReasonRows item={item} />
      </Stack>
    );
  }
  if (item.kind === InboxKind.Permission && hasReasonRows(item)) {
    return <CardReasonRows item={item} />;
  }
  if (item.body === '') return null;
  if (item.kind === InboxKind.Permission) {
    return (
      <Code block style={APPROVED_TEXT}>
        {item.body}
      </Code>
    );
  }
  // A long body folds to its first lines, so the answer sits near the top of the card.
  const body = (
    <ShowAllFold maxHeight={fold}>
      <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
        <CodeSpans text={item.body} />
      </Text>
    </ShowAllFold>
  );
  // A failed run's skipped calls are folded behind a link under the words.
  const skipped = item.kind === InboxKind.Flag ? skippedCallsOf(item) : [];
  const skippedFold = skipped.length === 0 ? null : <SkippedCallsFold calls={skipped} />;
  // A lane's write to a guardrail file shows what it changed under the words.
  if (
    !withDiff ||
    item.kind !== InboxKind.Flag ||
    item.detail?.[GUARDRAIL_DIFF_DETAIL] === undefined
  )
    return skippedFold === null ? (
      body
    ) : (
      <Stack gap="xs">
        {body}
        {skippedFold}
      </Stack>
    );
  return (
    <Stack gap="xs">
      {body}
      {skippedFold}
      <GuardrailDiffBlock detail={item.detail} />
    </Stack>
  );
}

/**
 * The detail keys the daemon writes for a body nobody should approve without reading to the end
 * (`WHOLE_BODY` in `inbox/cause-detail.ts`) and for a lane's whole question (`ASKED_QUESTION_KEY` in
 * `packages/db`); the desktop reads them by name, as it does the daemon's other detail keys.
 */
const WHOLE_BODY_DETAIL = 'wholeBody';
const ASKED_QUESTION_DETAIL = 'askedQuestion';

/**
 * What of a lane's question stays above the answers: the question whole, with the context that follows it in
 * the body's other words returned apart. Null for a card that is not a lane's question.
 */
function laneQuestionOf(item: InboxItemDto): { question: string; context: string } | null {
  const asked = item.detail?.[ASKED_QUESTION_DETAIL];
  if (item.kind !== InboxKind.Question || typeof asked !== 'string' || asked.trim() === '')
    return null;
  // A body that starts with the question holds the context after it; one that does not is all context.
  const context = item.body.startsWith(asked) ? item.body.slice(asked.length) : item.body;
  return { question: asked, context: context.trim() === asked.trim() ? '' : context.trim() };
}

/** About twelve lines of a card's body before the rest folds behind Show All. */
const BODY_FOLD_PX = 260;

/** About six lines, for a body that follows the card's own sentence, so the answers stay in reach. */
const CONTEXT_FOLD_PX = 130;

/** The pages the desktop app's opener may open, as its capability (`opener:allow-open-url`) says. */
const GITHUB_PAGE = 'https://github.com/';

/**
 * The page a flag card offers to open (`detail.link`, such as a failing check): a github.com page
 * only. The daemon's text is not trusted to be a link, and the desktop app opens nothing else, so a
 * check elsewhere (a third-party CI) gets no button; the card's body holds its address regardless.
 */
/** Whether the card says an account has no model 10db may run, which is fixed under Settings › Accounts. */
function needsAccountModels(item: InboxItemDto): boolean {
  const card = AccountCardDetail.safeParse(item.detail?.[ACCOUNT_CARD_DETAIL]);
  return card.success && card.data.problem === AccountProblem.NoUsableModel;
}

/** The one line saying why the card recommends its answer (`detail.recommendationReason`), or null. */
function recommendationReasonOf(item: InboxItemDto): string | null {
  const reason = z.string().min(1).safeParse(item.detail?.[RECOMMENDATION_REASON_DETAIL]);
  return reason.success ? reason.data : null;
}

/** The Integrations card a flag card sends the builder to (`detail.openIntegrations`), or null. */
function integrationsFocusOf(item: InboxItemDto): string | null {
  const focus = z.string().min(1).safeParse(item.detail?.[OPEN_INTEGRATIONS_DETAIL]);
  return focus.success ? focus.data : null;
}

/** The task a proposal's Attach Files answer attaches to (`detail.attachToTaskId`), or null for any other card. */
export function attachTaskOf(item: InboxItemDto): TaskId | null {
  if (!item.options.some((option) => option.label === PROPOSAL_ATTACH_FILES)) return null;
  const task = TaskId.safeParse(item.detail?.[PROPOSAL_ATTACH_TASK_DETAIL]);
  return task.success ? task.data : null;
}

/** What 10db tells the next run when the card's try-again answer is sent, and which answer that is. */
function retryNoteOf(
  item: InboxItemDto,
): { readonly choice: string; readonly note: string } | null {
  const option = item.options.find((o) => startingNote(item, o.label) !== '');
  return option === undefined
    ? null
    : { choice: optionLabel(item, option, null), note: startingNote(item, option.label) };
}

function cardLink(item: InboxItemDto): string | null {
  if (item.kind !== InboxKind.Flag) return null;
  const link = item.detail?.['link'];
  return typeof link === 'string' && link.startsWith(GITHUB_PAGE) ? link : null;
}

/** A card, whose text boxes take dictation with its own project's words and account. */
export function InboxCard({ item, ...card }: InboxCardProps) {
  return (
    <DictationProject value={item.projectId}>
      <CardOfKind {...card} item={item} />
    </DictationProject>
  );
}

// Destructured: reading `props.x` in render, with a ref among the props, trips react-hooks/refs.
function CardOfKind({
  item: stored,
  count,
  selected,
  choice,
  note,
  recording,
  error,
  pending,
  noteRef,
  onChoose,
  onNote,
  onRecord,
  sendBackNote,
  onSendBackNote,
  onAnsweredElsewhere,
  onSubmit,
  onDismiss,
  framed = true,
  inTask = false,
  context: said = null,
  shortcuts: shortcutsWanted = true,
  answeringMyself = false,
  onAnswerMyself = () => undefined,
}: InboxCardProps) {
  // A touch screen has no keys, so its cards show no key hints.
  const touch = useMediaQuery('(pointer: coarse)', false);
  const shortcuts = shortcutsWanted && !touch;
  // A phone held upright is too short for a permission card's call and its answers at once.
  const narrow = useMediaQuery('(max-width: 600px) and (min-height: 560px)', false);
  // A principle card is shown as it would be accepted now: its area may have gone since it was written.
  const principle = usePrincipleOf(stored, selected);
  const projects = useProjects().data;
  const item = landedCard(
    stored,
    principle,
    projects?.find((p) => p.id === stored.projectId)?.areas,
  );
  const people = usePeople().data ?? [];
  const slackTeam = useProjectIntegrations(item.projectId).data?.slack.teamId ?? null;
  const mode = stakeholderMode(item, people, slackTeam);
  const review = mcpReview(item);
  const hooks = hookReview(item);
  const noHookPicked = useNoHookPicked(item, choice);
  const rejection = reviewRejection(item);
  const session = useSessionOfCard(item);
  const taskOfCard = useTaskOfCard(item);
  // Only a task a chat made has a session to open, and its own drawer has a button for it.
  const fromChat = useTaskSession(taskOfCard).data?.fromChat ?? null;
  const batch = useBatchActions(item, onDismiss);
  const openSession = useOpenSessionNotice();
  const [asking, setAsking] = useState(false);
  const slot = useContext(CardAskSlot);
  const header = (
    extra: ReactNode = null,
    sentence: { readonly text: string; readonly testId: string } | null = null,
  ) => (
    <CardHeader
      item={inTask ? { ...item, projectId: null } : item}
      icon={KIND_ICONS[item.kind]}
      source={
        inTask ? null : session === null ? (
          <CardSource item={item} linked={!framed} />
        ) : (
          <SessionSource chat={session} />
        )
      }
      sentence={sentence}
      // A question 10db went ahead on waits on no one, and a hook card says why in full above its answers.
      why={isAssumedQuestion(item) || hooks !== null ? null : whyYou(item)}
      count={count}
      framed={framed}
      extra={extra}
    />
  );

  const sendBack = {
    item,
    framed,
    note: sendBackNote,
    onNote: onSendBackNote,
    ...(onAnsweredElsewhere === undefined ? {} : { onAnsweredElsewhere }),
  };

  if (item.kind === InboxKind.Plan) {
    return <PlanCard {...sendBack} header={header()} />;
  }

  if (isPrecedentCard(item)) {
    return <PrecedentCard item={item} framed={framed} header={header()} />;
  }

  if (item.kind === InboxKind.Acceptance) {
    return <AcceptanceCard {...sendBack} header={header()} />;
  }

  if (item.kind === InboxKind.Watchpoint) {
    return <WatchpointCard {...sendBack} header={header()} />;
  }

  if (item.kind === InboxKind.Feedback) {
    return (
      <FeedbackCard
        item={item}
        framed={framed}
        onAnsweredElsewhere={onAnsweredElsewhere}
        header={header()}
      />
    );
  }

  if (item.kind === InboxKind.Check) {
    return <CheckCard {...sendBack} header={header()} />;
  }

  if (
    (mode === StakeholderMode.Draft || mode === StakeholderMode.Failed) &&
    item.send !== null &&
    !answeringMyself
  ) {
    return (
      <SlackPreview
        item={item}
        framed={framed}
        send={item.send}
        people={people}
        onAnswerMyself={() => {
          onAnswerMyself(true);
        }}
        header={header()}
      />
    );
  }

  const hasOptions = item.options.length > 0;
  // The answers about waiting tasks sit under a small heading that counts and names them.
  const waitingHeading = waitingTasksOf(item);
  const firstWaitingAnswer = item.options.findIndex((o) => WAITING_TASK_ANSWERS.has(o.label));
  const brief = briefOf(item);
  // The chosen answer asks for the builder's note: the field says so, and Send Answer waits for it.
  const noteRequired = item.options.find((option) => option.label === choice)?.needsNote === true;
  const noteMissing = noteRequired && note.trim() === '';
  // A review's findings are what its note repeats, so only another kind of stop shows the note.
  const nextRun = rejection === null ? retryNoteOf(item) : null;
  const nextRunSays = nextRun === null ? null : readRetryNote(nextRun.note);
  // What stopped a run is what its answers turn on, so it stands above them, with what 10db makes of it.
  const failedCheck = rejection === null ? failedCheckOf(item) : null;
  const stopped = (rejection !== null && saysWhy(rejection)) || failedCheck !== null;
  const fullReview = rejection !== null && listsFindings(rejection) ? rejection.summary : null;
  const attachTo = attachTaskOf(item);
  const why = recommendationReasonOf(item);
  const link = cardLink(item);
  const opens = cardOpens(item);
  // A report is what its card is for, so reading it is a button in the bar, and what it holds is a line of its own.
  const report = opens?.to === 'radar_report' ? opens : null;
  // A card that closes itself when its cause clears is never dismissed, so with no answer to send it has no button.
  const closesItself = item.detail?.[CARD_CLOSES_ITSELF] === true;
  // Parking the task stops the run and records nothing, so the control goes while that is chosen.
  const recordable =
    item.kind === InboxKind.Question && hasOptions && !(choice !== null && isParkChoice(choice));

  const askable =
    (mode === StakeholderMode.Unrouted || mode === StakeholderMode.Pending) && hasOptions;
  const suggested = suggestedPerson(item, people);
  // What is not the answer goes in the bar's ⋯ menu, so the card asks one thing. A card with no answer keeps its
  // way to the session as a button.
  const more: readonly BarMore[] = [
    ...(recordable && recording === null
      ? [
          {
            label: 'Record as a Decision',
            onClick: () => {
              onRecord(PROJECT_DECISION);
            },
          },
        ]
      : []),
    ...(askable && suggested === undefined
      ? [
          {
            label: 'Ask Someone',
            onClick: () => {
              setAsking(true);
            },
          },
        ]
      : []),
  ];
  const sessionWay: BarMore | null =
    session !== null
      ? {
          label: 'Open Session',
          onClick: () => {
            openSession.open(session.id);
          },
        }
      : fromChat !== null && !inTask
        ? {
            label: 'Open Session',
            onClick: () => {
              openSession.open(fromChat.chatId);
            },
          }
        : null;

  // A card's own listing takes the body's place, so it has none to fold.
  const replacesBody = review !== null || hooks !== null;
  const lane = laneQuestionOf(item);
  // What an answer approves, or says in words nothing else does, stays above the answers: a permission's command or
  // paths, a run's skipped calls, and the body of any card with answers and no brief, which has no other words for
  // what they do. A lane's question is never cut either; the context after it folds.
  const wholeAbove =
    !replacesBody &&
    lane === null &&
    (item.kind === InboxKind.Permission ||
      item.detail?.[WHOLE_BODY_DETAIL] === true ||
      (hasOptions && brief === null));
  // A permission card's "Why" is what the agent says and stays above; 10db's line on what allowing means repeats
  // its answer's own line, so it folds under Details. A command outside the sandbox keeps both beside it.
  const splitReasons =
    item.kind === InboxKind.Permission &&
    hasReasonRows(item) &&
    item.detail?.[UNSANDBOXED_DETAIL] !== true;
  const guardrailDiff =
    item.kind === InboxKind.Flag && item.detail?.[GUARDRAIL_DIFF_DETAIL] !== undefined;
  // A card's block (what an answer allows or deletes, whole) is always above the answers, whether or not the
  // card also has a brief.
  const blockAbove =
    !replacesBody && !wholeAbove && lane === null && hasOptions && blockRowsOf(item) !== null;
  // Any other body is what the builder has to know before answering, so its first lines are above the answers
  // too. Only a body the card says better another way (a block, or what stopped the run) waits in Details.
  const contextAbove = !replacesBody && !wholeAbove && lane === null && !blockAbove && !stopped;
  const bodyInDetails =
    (blockAbove || (stopped && !wholeAbove && !replacesBody)) && item.body !== '';
  // Where the body is above with no brief (or is an MCP listing), its first sentence adds nothing.
  const sentenceText =
    brief === null && (wholeAbove || contextAbove || lane !== null || review !== null)
      ? null
      : cardSentence(item);
  const context = contextAbove ? bodyAfter(brief?.happened ?? null, item.body) : '';
  const laneContext = lane === null || lane.context === '' ? null : { ...item, body: lane.context };
  // What running a hook reaches is said only in why the card is yours, so it is read before answering, as is
  // what a stopped run needs to go on. Every other card's line folds under Details.
  const yoursAbove = brief !== null && (hooks !== null || stopped) ? brief.yours : null;
  const sentence =
    sentenceText === null || repeatsTitle(sentenceText, item.title)
      ? null
      : { text: sentenceText, testId: brief === null ? 'card-sentence' : 'brief-happened' };
  // A brief's sentence the title already says shows nowhere above, so Details opens with it.
  const hiddenHappened =
    brief !== null && sentenceText !== null && sentence === null ? brief.happened : null;

  // While the card's chat asks to give it an answer, that question is the only one on screen (`CardActions`).
  const offersAnswers = hasOptions && slot?.answering !== true;
  const answers = offersAnswers ? (
    <Radio.Group value={choice} onChange={onChoose} aria-label="Answer">
      <Stack gap="xs">
        {item.options.map((option, index) => (
          <Fragment key={option.label}>
            {index === firstWaitingAnswer && waitingHeading !== null ? (
              <Stack gap={2} mt="xs" data-testid="waiting-tasks">
                <Text size="xs" c="dimmed" data-testid="waiting-tasks-heading">
                  {waitingHeading.heading}
                </Text>
                {waitingHeading.titles.map((title) => (
                  <Text key={title} size="sm" style={{ overflowWrap: 'anywhere' }}>
                    {title}
                  </Text>
                ))}
                {waitingHeading.more > 0 ? (
                  <Text size="sm" c="dimmed">{`and ${String(waitingHeading.more)} more`}</Text>
                ) : null}
              </Stack>
            ) : null}
            <Radio.Card value={option.label} p="sm">
              <Group wrap="nowrap" align="flex-start">
                <Radio.Indicator />
                {shortcuts && index < 9 ? <Kbd size="xs">{index + 1}</Kbd> : null}
                <div>
                  <Group gap="xs">
                    <Text size="sm" fw={500}>
                      {optionLabel(item, option, principle?.area ?? null)}
                    </Text>
                    {item.recommendation === option.label ? (
                      <Badge size="xs" variant="outline">
                        Recommended
                      </Badge>
                    ) : null}
                  </Group>
                  {option.description === '' ? null : (
                    <Text size="xs" c="dimmed">
                      {option.description}
                    </Text>
                  )}
                  {marks(option) === '' ? null : (
                    <Text size="xs" c="dimmed">
                      {marks(option)}
                    </Text>
                  )}
                  {why !== null && item.recommendation === option.label ? (
                    <Text size="xs" mt={4} data-testid="recommendation-reason">
                      {why}
                    </Text>
                  ) : null}
                </div>
              </Group>
            </Radio.Card>
          </Fragment>
        ))}
      </Stack>
    </Radio.Group>
  ) : null;
  // Where 10db recommends nothing, the card offers to have its answers explained.
  const explainable =
    hasOptions && item.recommendation === null && item.kind !== InboxKind.Permission;
  // On a phone a permission card's answers are held at the foot with Send Answer, on screen however long the
  // call is; the card's text scrolls behind them. A wider or shorter screen keeps them in the card's own column,
  // which the bar's `margin-top: auto` would otherwise pull apart.
  const holdAnswers = !framed && narrow && item.kind === InboxKind.Permission;

  return (
    <CardSurface framed={framed} selected>
      <Stack gap={framed ? 'sm' : 'md'} className={framed ? undefined : classes['content']}>
        {header(
          <>
            {principle ? (
              <Badge size="xs" variant="outline" style={{ flexShrink: 0 }}>
                {PRINCIPLE_KIND_LABELS[principle.kind]}
              </Badge>
            ) : null}
          </>,
          sentence,
        )}
        {yoursAbove === null || hooks !== null ? null : (
          <Text size="sm" data-testid="brief-yours">
            {yoursAbove}
          </Text>
        )}
        {rejection === null ? null : <ReviewRejection review={rejection} />}
        {failedCheck === null ? null : <FailedCheck failed={failedCheck} />}
        {review ? (
          <McpApprovalDetails review={review} body={item.body} />
        ) : hooks ? (
          <HookApprovalDetails item={item} review={hooks} />
        ) : splitReasons ? (
          <Stack gap="xs">
            {cardCallOf(item) !== null ? (
              <CardCall item={item} />
            ) : item.body === '' ? null : (
              <Code block style={APPROVED_TEXT}>
                {item.body}
              </Code>
            )}
            <CardReasonRows item={item} part="why" />
          </Stack>
        ) : wholeAbove ? (
          blockRowsOf(item) === null ? (
            <CardBody item={item} />
          ) : (
            <CallBlock item={item} />
          )
        ) : blockAbove ? (
          <CallBlock item={item} />
        ) : lane !== null ? (
          <>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              <CodeSpans text={lane.question} />
            </Text>
            {laneContext === null ? null : <CardBody item={laneContext} fold={CONTEXT_FOLD_PX} />}
          </>
        ) : contextAbove && context !== '' ? (
          <CardBody item={{ ...item, body: context }} withDiff={false} fold={CONTEXT_FOLD_PX} />
        ) : null}
        {yoursAbove === null || hooks === null ? null : (
          <YoursLine item={item} yours={yoursAbove} />
        )}
        {guardrailDiff && !wholeAbove && !replacesBody ? (
          <GuardrailDiffBlock detail={item.detail} />
        ) : null}
        {explainable ? slot?.explain : null}
        {holdAnswers ? null : answers}
        {attachTo === null ? null : (
          // A lane asked for files: they are attached here, to its task, and the first to land picks the answer.
          <TaskAttachments
            taskId={attachTo}
            label={
              <Text size="sm" fw={500}>
                Files for the Task That Asked
              </Text>
            }
            onAttached={() => {
              onChoose(PROPOSAL_ATTACH_FILES);
            }}
          />
        )}
        {recordable && recording !== null ? (
          <RecordDecision item={item} value={recording} onChange={onRecord} />
        ) : null}
        {needsAccountModels(item) ? (
          // The account's drawer has no route of its own, so this opens the section that lists its accounts.
          <SettingsLink section={SettingsSectionKey.Accounts}>
            Open Accounts in Settings
          </SettingsLink>
        ) : null}
        {integrationsFocusOf(item) === null ? null : (
          <SettingsLink
            section={SettingsSectionKey.Integrations}
            focus={integrationsFocusOf(item) ?? undefined}
          >
            Open Integrations
          </SettingsLink>
        )}
        {opens === null || report !== null ? null : <CardOpensLink opens={opens} />}
        {report?.counts === undefined ? null : (
          <Text size="sm" c="dimmed">
            {report.counts}
          </Text>
        )}
        <StepLogLink item={item} />
        <RouteLineRow item={item} people={people} mode={mode} teamId={slackTeam} />
        <SentNotice item={item} />
        {mode === StakeholderMode.Copy ? (
          <ComposedMessage item={item} recipients={copyRecipients(item, people, slackTeam)} />
        ) : null}
        {answeringMyself && item.send !== null ? (
          <SendInsteadLink
            names={andList(item.send.people.filter((p) => p.recipient).map((p) => p.name))}
            onClick={() => {
              onAnswerMyself(false);
            }}
          />
        ) : null}
        <CardDetails
          item={item}
          happened={hiddenHappened}
          yoursAbove={yoursAbove !== null}
          more={
            fullReview !== null ||
            nextRun !== null ||
            bodyInDetails ||
            said !== null ||
            (splitReasons && hasConsequence(item))
          }
        >
          {nextRun === null || nextRunSays === null ? null : (
            <CardSection label={`What ${nextRun.choice} tells the next run`}>
              <Quoted>
                <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                  <CodeSpans text={nextRunSays.says} />
                </Text>
                {nextRunSays.printed === null ? null : (
                  <Text size="sm" c="dimmed">
                    Then the output above, word for word.
                  </Text>
                )}
              </Quoted>
            </CardSection>
          )}
          {fullReview === null ? null : <FullReview summary={fullReview} />}
          {splitReasons ? <CardReasonRows item={item} part="consequence" /> : null}
          {bodyInDetails ? (
            <CardSection label={stopped ? 'What 10db recorded' : 'The card in full'}>
              <CardBody item={item} withDiff={false} />
            </CardSection>
          ) : null}
          {said}
        </CardDetails>
        {openSession.notice}
      </Stack>
      <CardActions
        framed={framed}
        above={holdAnswers ? answers : null}
        start={[
          sessionWay === null || hasOptions ? null : <CardLinkButton {...sessionWay} />,
          link === null ? null : <ExternalLink url={link} label="Open on GitHub" asButton />,
          report === null ? null : (
            <Button
              variant="default"
              renderRoot={(props) => (
                <Link {...props} to="/radar/runs/$runId" params={{ runId: report.runId }} />
              )}
            >
              {report.label}
            </Button>
          ),
        ]}
        error={error ?? batch.error}
        decision={
          // The choices' own lines say what each answer does; the bar's buttons (Try Again, Drop This Work) have none
          // of their own, so their line shows with a brief too.
          brief === null || batch.buttons.length > 0
            ? decisionLine(item, { batch: batch.offers, closesItself, count })
            : null
        }
        noteRef={noteRef}
        note={
          hasOptions
            ? {
                value: note,
                onChange: onNote,
                onSubmit,
                required: noteRequired,
              }
            : null
        }
        extra={
          askable && suggested !== undefined ? (
            <AskSuggested item={item} people={people} suggested={suggested} />
          ) : null
        }
        more={sessionWay !== null && hasOptions ? [...more, sessionWay] : more}
        aroundMore={(menu) =>
          askable && suggested === undefined ? (
            <AskSomeonePopover item={item} people={people} opened={asking} onChange={setAsking}>
              <span>{menu}</span>
            </AskSomeonePopover>
          ) : (
            menu
          )
        }
        secondary={batch.buttons}
        primary={
          hasOptions || !closesItself
            ? {
                label: hasOptions ? 'Send Answer' : count > 1 ? 'Dismiss All' : 'Dismiss',
                loading: pending,
                disabled: noteMissing || noHookPicked,
                onClick: onSubmit,
                ...(shortcuts ? { hint: KeyHint.Enter } : {}),
              }
            : null
        }
      />
    </CardSurface>
  );
}
