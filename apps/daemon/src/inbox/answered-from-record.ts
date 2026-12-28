import {
  Answerer,
  capCardBody,
  CARD_ANSWERED_FROM,
  CARD_RESOLUTION,
  CARD_TITLE_MAX,
  CardDecider,
  cardTitleFor,
  clipText,
  DECISION_CATEGORIES,
  decisionDetail,
  InboxKind,
  InboxState,
  isBuildersAnswer,
  isParkChoice,
  RiskKindKey,
  SourceKind,
  type AnsweredFrom,
  type CardResolution,
  type InboxItemId,
  type InboxOption,
  type ProjectId,
  type QuestionCategory,
  type SessionId,
  type TaskDto,
  type TaskId,
  type Urgency,
  type WorkstreamId,
} from '@10db/contracts';
import {
  activeClaims,
  ASKED_TOPIC_KEY,
  askedQuestionOf,
  decidedQuestions,
  getProject,
  getTask,
  insertInboxItem,
  insertSystemNotice,
  listKinds,
  updateInboxItem,
  type DecidedQuestion,
  type WriteContext,
} from '@10db/db';
import { quotedWords } from '../knowledge';
import { lanePrerequisiteOf } from './lane-prerequisite';

/** A lane's question, as far as deciding whether a record already answers it needs. */
export interface LaneQuestion {
  readonly projectId: ProjectId;
  readonly taskId: TaskId;
  readonly workstreamId: WorkstreamId;
  readonly sessionId: SessionId | null;
  readonly category: QuestionCategory;
  /** The whole question, as the lane asked it: the card's own title is cut from it. */
  readonly title: string;
  readonly topic: string | null;
  readonly options: readonly InboxOption[];
  readonly urgency: Urgency;
  /** What the lane said about the consequences and the affected scope. */
  readonly context: readonly string[];
  readonly oneWayDoor: boolean;
  readonly prerequisite: boolean;
}

/** What the lane's `ask_human` returns for a question a record answered. */
export interface AnswerForLane {
  readonly inboxId: InboxItemId;
  readonly answer: string;
  readonly note: string;
  readonly assumed: false;
}

/**
 * Word stems that mark a question as one the builder is asked every time: a wrong repeat about
 * security, sign-in, stored data or what the project depends on costs more than a card. Matched
 * anywhere in a word, so the screen errs toward asking.
 */
const RISKY_STEMS = [
  // security and sign-in
  'secur',
  'auth',
  'credential',
  'secret',
  'passw',
  'passphrase',
  'token',
  'permission',
  'sandbox',
  'crypt',
  'login',
  'logout',
  'signin',
  'signup',
  'session',
  'cookie',
  'account',
  'privacy',
  'personal',
  'admin',
  'privilege',
  'vulnerab',
  'exploit',
  'certificat',
  // stored data
  'migrat',
  'schema',
  'database',
  'sql',
  'postgres',
  'mongo',
  'persist',
  'backfill',
  'delet',
  'purg',
  'backup',
  'retention',
  // what the project depends on
  'dependenc',
  'packag',
  'librar',
  'framework',
  'plugin',
  'polyfill',
  'licen',
  'upgrad',
  'install',
  'vendor',
  'third-party',
  'third party',
  'ourselves',
];

/** Short or common words that count only at the start of a word, so they don't match inside others. */
const RISKY_WORDS = [
  // security and sign-in
  'sign(?:ed|s|ing)?[ -]?(?:in|up|out)\\b',
  'log(?:ged|s|ging)?[ -]?(?:in|out)\\b',
  '(?:api|private|ssh)[ -]?keys?\\b',
  'keys?\\b',
  'ssh\\b',
  'pii\\b',
  'sso\\b',
  'mfa\\b',
  '2fa\\b',
  'access(?:es|ed|ing)?\\b',
  'roles?\\b',
  'jwts?\\b',
  'xss\\b',
  'csrf\\b',
  'cors\\b',
  'tls\\b',
  'ssl\\b',
  // stored data
  'data',
  'records?\\b',
  'columns?\\b',
  'tables?\\b',
  'stor(?:e|ed|es|ing|age)\\b',
  'drop\\b',
  'wipe',
  'truncat',
  'erase',
  // what the project depends on, or building it instead
  'sdks?\\b',
  'p?npm\\b',
  'crates?\\b',
  'gems?\\b',
  'pip\\b',
  'bump',
  'versions?\\b',
  'open[ -]?source',
  'off[ -]the[ -]shelf',
  'in[ -]house\\b',
  'our own\\b',
  'from scratch',
  'hand[ -]?roll',
];

const ASKED_EVERY_TIME = new RegExp(
  [...RISKY_STEMS, ...RISKY_WORDS.map((word) => `\\b${word}`)].join('|'),
  'i',
);

const RISK_KINDS: ReadonlySet<string> = new Set(Object.values(RiskKindKey));

/** A question's words without what two askings of it may differ in: case, spacing and end punctuation. */
function sameWords(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[?.!]+$/, '')
    .trimEnd();
}

/** What makes two questions of one category the same question: its words, its topic and its choices. */
function questionKey(title: string, topic: string | null, options: readonly InboxOption[]): string {
  const labels = options.filter((o) => !isParkChoice(o.label)).map((o) => sameWords(o.label));
  return JSON.stringify([
    sameWords(title),
    topic === null ? null : sameWords(topic),
    [...new Set(labels)].sort(),
  ]);
}

/**
 * Whether the run works on a risk kind's ground: its task holds the kind, or its task's areas or the claims
 * the run holds now name what implies one. A hazard claimed after the run started never resizes its task,
 * and a kind the builder took off the task still marks the ground as one where a wrong repeat costs most.
 */
function onRiskyGround(ctx: WriteContext, question: LaneQuestion, task: TaskDto): boolean {
  if (task.kinds.some((kind) => RISK_KINDS.has(kind.key))) return true;
  const names = new Set([
    ...task.areas,
    ...activeClaims(ctx.tx, question.workstreamId).map((claim) => claim.name),
  ]);
  return listKinds(ctx.tx).some(
    (kind) => RISK_KINDS.has(kind.key) && kind.impliedBy.some((name) => names.has(name)),
  );
}

function isRisky(ctx: WriteContext, question: LaneQuestion, task: TaskDto): boolean {
  if (onRiskyGround(ctx, question, task)) return true;
  return [
    question.title,
    question.topic ?? '',
    ...question.context,
    ...question.options.flatMap((o) => [o.label, o.description]),
  ].some((text) => ASKED_EVERY_TIME.test(text));
}

interface Standing {
  readonly choice: string;
  readonly note: string | null;
  readonly decision: DecidedQuestion;
}

/**
 * The builder's answer that stands for this question, or null. Only the newest decision made on the
 * question counts: one taken back, replaced, made by anyone else or said only for some folders leaves
 * the question to be asked again, never to an older answer.
 */
function standingAnswer(ctx: WriteContext, question: LaneQuestion, task: TaskDto): Standing | null {
  const key = questionKey(question.title, question.topic, question.options);
  const latest = decidedQuestions(ctx.tx, {
    projectId: question.projectId,
    areas: task.areas,
    category: question.category,
  }).find(({ card }) => {
    const topic = card.detail?.[ASKED_TOPIC_KEY];
    return (
      questionKey(askedQuestionOf(card), typeof topic === 'string' ? topic : null, card.options) ===
      key
    );
  });
  if (!latest?.current || latest.namesParts) return null;
  if (latest.sourceKind !== SourceKind.InboxAnswer) return null;
  const answer = latest.card.answer;
  if (answer === null || !isBuildersAnswer(answer)) return null;
  // An answer that also filed a task did more than choose, and a repeat of it would not.
  if (lanePrerequisiteOf(latest.card.detail) !== null) return null;
  const chosen = question.options.find(
    (o) => !isParkChoice(o.label) && sameWords(o.label) === sameWords(answer.choice),
  );
  if (chosen === undefined) return null;
  return { choice: chosen.label, note: answer.note ?? null, decision: latest };
}

/**
 * Answers a lane's question with the builder's own answer to the same one, when the project asks for
 * that: the card is written already resolved, naming the decision, and the task's thread says so. Null
 * when the question has to reach the Inbox.
 */
export function answerFromRecord(ctx: WriteContext, question: LaneQuestion): AnswerForLane | null {
  if (!getProject(ctx.tx, question.projectId).answerFromRecords) return null;
  if (question.oneWayDoor || question.prerequisite) return null;
  if (!DECISION_CATEGORIES.includes(question.category)) return null;
  const task = getTask(ctx.tx, question.taskId);
  if (isRisky(ctx, question, task)) return null;
  const standing = standingAnswer(ctx, question, task);
  if (standing === null) return null;

  const { choice, note, decision } = standing;
  const decidedOn = decision.decidedAt.slice(0, 10);
  const card = insertInboxItem(ctx, {
    projectId: question.projectId,
    kind: InboxKind.Question,
    title:
      question.topic === null
        ? clipText(question.title, CARD_TITLE_MAX)
        : cardTitleFor(question.topic, question.title),
    body: capCardBody([question.title, ...question.context].join('\n'), question.title),
    question: question.title,
    options: question.options,
    recommendation: null,
    category: question.category,
    urgency: question.urgency,
    // Without a decider in its detail a question reads as the builder's own.
    detail: decisionDetail({ decider: CardDecider.Rule }),
    foldKey: null,
    targets: [{ workstreamId: question.workstreamId, sessionId: question.sessionId }],
    topic: question.topic,
    decider: CardDecider.Rule,
  });
  const from: AnsweredFrom = { decisionId: decision.decisionId };
  const resolution: CardResolution = {
    by: '10db',
    reason: `answered "${choice}" from your decision of ${decidedOn} (${decision.decisionId})`,
  };
  updateInboxItem(ctx, card.id, {
    state: InboxState.Resolved,
    answer: { choice, answerer: Answerer.Rule },
    detail: { ...card.detail, [CARD_ANSWERED_FROM]: from, [CARD_RESOLUTION]: resolution },
  });
  insertSystemNotice(
    ctx,
    task.id,
    `10db answered ${quotedWords(question.title)} with ${quotedWords(choice)}, from your decision of ${decidedOn} (${decision.decisionId}).`,
  );
  const words = note === null ? '' : ` Their note then: ${quotedWords(note)}`;
  return {
    inboxId: card.id,
    answer: choice,
    note: `The builder already answered this question (decision ${decision.decisionId}, ${decidedOn}). Follow that answer, even if you named another option in assume.${words}`,
    assumed: false,
  };
}
