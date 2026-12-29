import {
  BrowserAction,
  BrowserToolInputs,
  BrowserToolName,
  CardCallBody,
  ChatToolInputs,
  ChatToolName,
  visibleBlock,
  visibleLine,
  type InboxItemId,
  type TaskId,
} from '@10db/contracts';
import { CARD_TITLE_LIMIT, nameIn } from './card-words';

// What a permission card says of a call to one of 10db's own tools, in place of its input as JSON.

/** What 10db knows that the call's input doesn't say. */
export interface OwnToolFacts {
  /** The branch a push or a pull request leaves from: the one the session's folder is on. */
  readonly branch: string | null;
  /** The project's base branch, which a pull request lands on when its call names none. */
  readonly base: string;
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

const PAGE_ACTIONS: Readonly<Record<BrowserAction, string>> = {
  [BrowserAction.Click]: 'Click on the page in its browser',
  [BrowserAction.Fill]: 'Type into a field in its browser',
  [BrowserAction.Select]: 'Choose an option in its browser',
  [BrowserAction.Check]: 'Tick a box in its browser',
  [BrowserAction.Press]: 'Press a key in its browser',
};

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
    (input) => {
      const call = ChatToolInputs.merge_pull_request.safeParse(input).data;
      if (call === undefined) return null;
      const number = `#${String(call.number)}`;
      return words(
        around('Merge pull request ', number),
        sentence(`merge pull request ${number} into its base branch`),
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
      const title = PAGE_ACTIONS[call.action];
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
