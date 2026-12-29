import {
  BROWSER_ACTION_WORDS,
  BrowserToolInputs,
  BrowserToolName,
  CardCallBody,
  ChatToolInputs,
  ChatToolName,
  RequiredChecksState,
  visibleBlock,
  visibleLine,
  type InboxItemId,
  type TaskId,
} from '@10db/contracts';
import type { RequiredChecks } from '../github';
import { CARD_TITLE_LIMIT, nameIn } from './card-words';

// What a permission card says of a call to one of 10db's own tools, in place of its input as JSON.

/** What 10db knows that the call's input doesn't say. */
export interface OwnToolFacts {
  /** The branch a push or a pull request leaves from: the one the session's folder is on. */
  readonly branch: string | null;
  /** The project's base branch, which a pull request lands on when its call names none. */
  readonly base: string;
  /**
   * The checks of the pull request a merge names, as they stood when it was asked: null when the read failed,
   * undefined where none was tried.
   */
  readonly checks: RequiredChecks | null | undefined;
  readonly taskTitle: (id: TaskId) => string | null;
  readonly cardTitle: (id: InboxItemId) => string | null;
}

export interface OwnToolWords {
  /** One sentence, whole within a card's title. */
  readonly title: string;
  /** The brief's sentence: the same, with what the title has no room for. */
  readonly happened: string;
  /** What else the call sends; empty when the title says it all. */
  readonly body: string;
  readonly drawn: CardCallBody;
}

const OWN_PREFIX = 'mcp__10db__';

/** A sentence around one name, the name cut to what is left of the title; `whole` is the name when it was cut. */
function around(
  before: string,
  name: string,
  after = '',
): { readonly title: string; readonly whole: string | null } {
  const shown = nameIn(name, CARD_TITLE_LIMIT - before.length - after.length);
  return {
    title: `${before}${shown}${after}`,
    whole: shown === visibleLine(name) ? null : name,
  };
}

/** The paragraphs of a body, hidden characters shown, those with nothing to say left out. */
const paragraphs = (...parts: readonly (string | null | undefined)[]): string =>
  visibleBlock(
    parts
      .filter((part) => part !== null && part !== undefined && part !== '')
      .join('\n\n')
      .replace(/\r\n?/g, '\n'),
  );

/** A name as a markdown code span, fenced by more backticks than any run in it, so the name can't close it. */
function codeSpan(name: string): string {
  const shown = visibleLine(name);
  const runs = (shown.match(/`+/g) ?? []).map((run) => run.length);
  if (runs.length === 0) return `\`${shown}\``;
  const fence = '`'.repeat(Math.max(...runs) + 1);
  return `${fence} ${shown} ${fence}`;
}

function words(
  said: { readonly title: string; readonly whole: string | null },
  happened: string,
  body = paragraphs(said.whole),
  drawn: CardCallBody = CardCallBody.Text,
): OwnToolWords {
  return { title: said.title, happened: visibleLine(happened), body, drawn };
}

const sentence = (what: string): string =>
  `The agent wants to ${what}, and none of your rules covers it.`;

/** A sentence about the task a tool names, by its title. */
function ofTask(verb: string, taskId: TaskId, facts: OwnToolFacts): OwnToolWords {
  const title = facts.taskTitle(taskId) ?? 'a task that is no longer here';
  return words(
    around(`${verb}: `, title),
    sentence(`${verb.charAt(0).toLowerCase()}${verb.slice(1)} “${title}”`),
  );
}

/** How many checks of one outcome a card names; the rest are counted. */
const CHECKS_NAMED = 5;

function counted(list: RequiredChecks['failing'], outcome: string): string | null {
  if (list.length === 0) return null;
  const named = list.slice(0, CHECKS_NAMED).map((check) => visibleLine(check.name));
  const more = list.length - named.length;
  if (more > 0) named.push(`and ${String(more)} more`);
  return `${String(list.length)} ${outcome} (${named.join(', ')})`;
}

/** Where a pull request's checks stand, in one line: what hasn't passed by name, what has by count. */
function checksLine(checks: RequiredChecks | null): string {
  if (checks === null) return "10db couldn't read its checks.";
  const passed = checks.passed?.length ?? 0;
  const rest = [
    counted(checks.failing, 'failed'),
    counted(checks.cancelled, 'cancelled'),
    counted(checks.pending, 'still running'),
  ].filter((part) => part !== null);
  const said =
    rest.length > 0
      ? [...rest, ...(passed === 0 ? [] : [`${String(passed)} passed`])].join(', ')
      : passed > 0
        ? `all ${String(passed)} passed`
        : checks.state === RequiredChecksState.None
          ? 'none had reported'
          : 'all were skipped';
  return `Checks when this was asked: ${said}.`;
}

type Say = (input: unknown, facts: OwnToolFacts) => OwnToolWords | null;

/**
 * The tools of 10db's own that can raise a permission card: GitHub's, the ones a judge reads, and a Full access
 * chat's browser. An input the tool would refuse says nothing here, and the card shows it as any other's.
 */
const SAY: ReadonlyMap<string, Say> = new Map<string, Say>([
  [
    ChatToolName.PushBranch,
    (_input, { branch }) => {
      const named = branch ?? 'the current branch';
      return words(around('Push ', named, ' to GitHub'), sentence(`push ${named} to GitHub`));
    },
  ],
  [
    ChatToolName.OpenPullRequest,
    (input, { branch, base }) => {
      const call = ChatToolInputs.open_pull_request.safeParse(input).data;
      if (call === undefined) return null;
      const said = around('Open a pull request: ', call.title);
      const from = branch === null ? 'the current branch' : codeSpan(branch);
      const branches = `From ${from} into ${codeSpan(call.base ?? base)}`;
      const sent = paragraphs(said.whole, call.body);
      return words(
        said,
        // The branches are the body's to say: every card draws it, and nothing there is cut.
        sentence('open a pull request'),
        sent === '' ? branches : `${branches}\n\n${sent}`,
        CardCallBody.Markdown,
      );
    },
  ],
  [
    ChatToolName.MergePullRequest,
    (input, { checks }) => {
      const call = ChatToolInputs.merge_pull_request.safeParse(input).data;
      if (call === undefined) return null;
      const number = `#${String(call.number)}`;
      return words(
        around('Merge pull request ', number),
        sentence(`merge pull request ${number} into its base branch`),
        checks === undefined ? '' : paragraphs(checksLine(checks)),
      );
    },
  ],
  [
    ChatToolName.CancelRun,
    (input, facts) => {
      const call = ChatToolInputs.cancel_run.safeParse(input).data;
      return call === undefined ? null : ofTask('Stop the run of', call.taskId, facts);
    },
  ],
  [
    ChatToolName.CloseTask,
    (input, facts) => {
      const call = ChatToolInputs.close_task.safeParse(input).data;
      return call === undefined ? null : ofTask('Close the task', call.taskId, facts);
    },
  ],
  [
    ChatToolName.ShipBatch,
    (input, facts) => {
      const call = ChatToolInputs.ship_batch.safeParse(input).data;
      return call === undefined ? null : ofTask('Ship the batch of', call.taskId, facts);
    },
  ],
  [
    ChatToolName.AbandonBatch,
    (input, facts) => {
      const call = ChatToolInputs.abandon_batch.safeParse(input).data;
      return call === undefined ? null : ofTask('Abandon the batch of', call.taskId, facts);
    },
  ],
  [
    ChatToolName.AnswerCard,
    (input, facts) => {
      const call = ChatToolInputs.answer_card.safeParse(input).data;
      if (call === undefined) return null;
      const card = facts.cardTitle(call.cardId) ?? 'a card that is no longer here';
      const said = around('Answer the card: ', card);
      return words(
        said,
        // The answer is the body's to say, so the card never says it twice.
        sentence(`answer the card “${card}”`),
        paragraphs(
          said.whole,
          `Answer: ${call.choice}`,
          call.note === undefined ? null : `Note: ${call.note}`,
        ),
      );
    },
  ],
  [
    BrowserToolName.Open,
    (input) => {
      const call = BrowserToolInputs.browser_open.safeParse(input).data;
      if (call === undefined) return null;
      const said = around('Open ', call.url, ' in its browser');
      return words(said, sentence(`open ${call.url} in its browser`));
    },
  ],
  [
    BrowserToolName.Act,
    (input) => {
      const call = BrowserToolInputs.browser_act.safeParse(input).data;
      if (call === undefined) return null;
      const title = BROWSER_ACTION_WORDS[call.action];
      return words(
        { title, whole: null },
        sentence(`${title.charAt(0).toLowerCase()}${title.slice(1)}`),
        paragraphs(
          call.value === undefined ? null : `Value: ${call.value}`,
          call.dialog === undefined ? null : 'Accepts the confirm the page raises.',
        ),
      );
    },
  ],
]);

/** The words for a call to one of 10db's own tools; null for any other call. */
export function ownToolWords(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
  facts: OwnToolFacts,
): OwnToolWords | null {
  if (!toolName.startsWith(OWN_PREFIX)) return null;
  return SAY.get(toolName.slice(OWN_PREFIX.length))?.(input, facts) ?? null;
}
