import {
  BROWSER_ACTION_WORDS,
  BrowserAction,
  BrowserToolName,
  ChatToolName,
  visibleBlock,
  visibleLine,
  type ToolCallView,
} from '@10db/contracts';
import { z } from 'zod';

// What a transcript row says of a call to one of 10db's own tools, in place of its input as JSON. The sentences
// are the permission cards' (`inbox/own-tool-words.ts` in the daemon), less what only the daemon knows.

type McpCall = Extract<ToolCallView, { kind: 'mcp' }>;
type Fields = Readonly<Record<string, unknown>>;

export interface OwnToolRow {
  /** The call as one sentence. */
  readonly sentence: string;
  /** What the call sends that the sentence leaves out, a field to a line; null when it says it all. */
  readonly rest: string | null;
}

/** 10db's own server, as the adapters name it. */
const OWN_SERVER = '10db';

const JsonObject = z.record(z.string(), z.unknown());

function objectIn(json: string): Fields | null {
  try {
    return JsonObject.safeParse(JSON.parse(json)).data ?? null;
  } catch {
    return null;
  }
}

/** What closes JSON that stops at the end of `start`: the open string, marked as cut, then what holds it. */
function closing(start: string): string {
  const open: string[] = [];
  let inString = false;
  for (let at = 0; at < start.length; at += 1) {
    const char = start[at];
    if (inString) {
      if (char === '\\') at += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') open.push('}');
    else if (char === '[') open.push(']');
    else if (char === '}' || char === ']') open.pop();
  }
  return `${inString ? '…"' : ''}${open.reverse().join('')}`;
}

/** The fields of an input kept as the start of its JSON: what was cut inside a field ends in an ellipsis. */
function fieldsOf(preview: string): Fields {
  const whole = objectIn(preview);
  if (whole !== null) return whole;
  for (let end = preview.length; end > 0; end -= 1) {
    const start = preview.slice(0, end);
    const fields = objectIn(`${start}${closing(start)}`);
    if (fields !== null) return fields;
  }
  return {};
}

/** The branch a finished push says it pushed; a push that has not finished names none. */
function pushedBranch(call: McpCall): string {
  const branch = call.resultTail === null ? undefined : objectIn(call.resultTail)?.['branch'];
  return typeof branch === 'string' && branch !== '' ? visibleLine(branch) : 'the current branch';
}

/** A sentence and the field it says whole, which the opened row then leaves out. */
interface Said {
  readonly sentence: string;
  readonly field?: string;
}

/**
 * A sentence that says one field's value, or null when the call has none. A value of several lines is said by its
 * first, so the opened row keeps the field; a single line is whole here, as an opened row wraps its sentence.
 */
function saying(fields: Fields, field: string, sentence: (value: string) => string): Said | null {
  const value = fields[field];
  if (typeof value !== 'string' || value.trim() === '') return null;
  const [first = '', ...more] = value.trim().split(/\r?\n/);
  const said = sentence(visibleLine(first));
  return more.length === 0 ? { sentence: said, field } : { sentence: said };
}

/** A sentence that ends in one field's value, or stands alone when the call has none. */
function ending(sentence: string, fields: Fields, field: string): Said {
  return saying(fields, field, (value) => `${sentence}: ${value}`) ?? { sentence };
}

const SAY: Readonly<Partial<Record<string, (fields: Fields, call: McpCall) => Said>>> = {
  [ChatToolName.PushBranch]: (_fields, call) => ({
    sentence: `Push ${pushedBranch(call)} to GitHub`,
  }),
  [ChatToolName.OpenPullRequest]: (fields) => ending('Open a pull request', fields, 'title'),
  [ChatToolName.MergePullRequest]: ({ number }) =>
    typeof number === 'number'
      ? { sentence: `Merge pull request #${String(number)}`, field: 'number' }
      : { sentence: 'Merge a pull request' },
  [ChatToolName.CancelRun]: () => ({ sentence: 'Stop the run of a task' }),
  [ChatToolName.CloseTask]: () => ({ sentence: 'Close a task' }),
  [ChatToolName.ShipBatch]: () => ({ sentence: 'Ship the batch of a task' }),
  [ChatToolName.AbandonBatch]: () => ({ sentence: 'Abandon the batch of a task' }),
  [ChatToolName.AnswerCard]: (fields) => ending('Answer a card', fields, 'choice'),
  [BrowserToolName.Open]: (fields) =>
    saying(fields, 'url', (url) => `Open ${url} in its browser`) ?? {
      sentence: 'Open a page in its browser',
    },
  [BrowserToolName.Act]: ({ action }) => {
    const known = z.enum(BrowserAction).safeParse(action).data;
    return known === undefined
      ? { sentence: 'Act on the page in its browser' }
      : { sentence: BROWSER_ACTION_WORDS[known], field: 'action' };
  },
};

/** The fields that name what a call is about, the most telling first. */
const SUBJECT_FIELDS = ['title', 'message', 'question', 'query', 'name'] as const;

/** Any other tool of 10db's: its name, which is a verb and what it acts on, and what the call is about. */
function byName(tool: string, fields: Fields): Said {
  const words = tool.replaceAll('_', ' ');
  const sentence = `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
  const field = SUBJECT_FIELDS.find((name) => typeof fields[name] === 'string');
  return field === undefined ? { sentence } : ending(sentence, fields, field);
}

/** The words of a call to one of 10db's own tools; null for another server's. */
export function ownToolRow(call: McpCall): OwnToolRow | null {
  if (call.server !== OWN_SERVER) return null;
  const fields = fieldsOf(call.argumentsPreview);
  const said = SAY[call.tool]?.(fields, call) ?? byName(call.tool, fields);
  const rest = Object.entries(fields)
    .filter(([name]) => name !== said.field)
    .map(([name, value]) => {
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      return `${visibleLine(name)}: ${visibleBlock(text)}`;
    });
  return { sentence: said.sentence, rest: rest.length === 0 ? null : rest.join('\n') };
}
