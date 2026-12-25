import { basename, dirname, resolve } from 'node:path';
import { ActionBodyKind, type ActionDto } from '@10db/contracts';
import { z } from 'zod';
import { actionNamed, namesFile } from './actions-command';
import type { CommandDeps } from './commands';
import { FileBody, FormBody, succeeded, textOf, type Answered } from './connection';
import { TendbError } from './errors';
import { parseJson, readJson } from './read-json';
import { fieldsOf } from './schema-text';

// Runs any action of the app's table (`actions-command.ts`): one input object becomes the request's path, query
// and body, and the answer is printed as JSON or saved to a file. The daemon judges the fields and who may send
// them; this only puts each where it goes.

/** What stands for the input file when the JSON comes beside the command line. */
const BESIDE = '-';
/** The header that carries the code of an action that asks first. */
const CONFIRM_HEADER = 'x-10db-confirm';
const CONFIRM_FLAG = '--confirm';
/** The most of an answer that is printed. */
const PRINTED_MAX_BYTES = 200 * 1024;

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

interface Line {
  readonly name: string;
  readonly input: string | undefined;
  /** Each `--id`, split at its first `=`. */
  readonly ids: readonly (readonly [name: string, value: string])[];
  readonly files: readonly string[];
  readonly out: string | undefined;
  readonly confirm: string | undefined;
  readonly dryRun: boolean;
}

/** The line read by its flags; `checkArguments` has refused one with an unknown flag or a flag with no value. */
function lineOf(args: readonly string[]): Line {
  const values = new Map<string, string[]>();
  const words: string[] = [];
  let dryRun = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg === '--dry-run') dryRun = true;
    else if (arg.startsWith('--')) {
      values.set(arg, [...(values.get(arg) ?? []), args[i + 1] ?? '']);
      i += 1;
    } else words.push(arg);
  }
  const ids = (values.get('--id') ?? []).map((pair) => {
    const at = pair.indexOf('=');
    if (at < 1) throw new TendbError(`--id takes <name>=<value>, not ${pair}`);
    return [pair.slice(0, at), pair.slice(at + 1)] as const;
  });
  return {
    name: words[0] ?? '',
    input: words[1],
    ids,
    files: values.get('--file') ?? [],
    out: values.get('--out')?.[0],
    confirm: values.get(CONFIRM_FLAG)?.[0],
    dryRun,
  };
}

/** The JSON the line names or that came beside it; no fields when it gives none. */
function inputOf(line: Line, deps: CommandDeps): unknown {
  if (line.input === undefined) return {};
  if (line.input !== BESIDE) return readJson(deps, line.input);
  const given = parseJson(deps.readInput());
  if (given === undefined) throw new TendbError('The input is not JSON.');
  return given;
}

const plainValue = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

/** A field's value as text parts: one for a plain value, one each for a list's, none for null. */
function textParts(name: string, value: unknown): string[] {
  if (value === null || value === undefined) return [];
  const values = Array.isArray(value) ? value : [value];
  return values.map((each) => {
    if (!plainValue(each)) throw new TendbError(`${name} takes text, a number, or a list of them`);
    return String(each);
  });
}

/** The path with each id in its place. An id of dots alone would name another address. */
function pathOf(action: ActionDto, ids: ReadonlyMap<string, string>): string {
  const wrong = action.params.filter((param) => /^\.{0,2}$/.test(ids.get(param) ?? ''));
  if (wrong.length > 0)
    throw new TendbError(
      `${action.name} needs ${wrong.join(', ')}: put it in the input, or give ` +
        wrong.map((param) => `--id ${param}=<value>`).join(' '),
    );
  return action.path.replace(/:(\w+)/g, (_, param: string) =>
    encodeURIComponent(ids.get(param) ?? ''),
  );
}

/** The files the line sends, as the action's body takes them: each a file that can be read. */
function filesOf(action: ActionDto, line: Line, deps: CommandDeps) {
  const fields = action.body?.kind === ActionBodyKind.Form ? action.body.files : [];
  const takesOne = action.body?.kind === ActionBodyKind.File;
  if (line.files.length > 0 && !takesOne && fields.length === 0)
    throw new TendbError(`${action.name} takes no file.`);
  if (takesOne && line.files.length !== 1)
    throw new TendbError(`${action.name} takes one file: give --file <path>`);
  return line.files.map((given) => {
    const named = fields.find((field) => given.startsWith(`${field}=`));
    const field = named ?? fields[0] ?? '';
    if (named === undefined && fields.length > 1)
      throw new TendbError(`Say which file it is: --file <${fields.join('|')}>=<path>`);
    const path = named === undefined ? given : given.slice(named.length + 1);
    try {
      deps.fileSize(path);
    } catch (e) {
      throw new TendbError(`${path}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return { field, path: resolve(deps.cwd, path) };
  });
}

/** The body: what is left of the input once its ids and query fields are taken, or the file. */
function bodyOf(
  action: ActionDto,
  fields: ReadonlyMap<string, unknown>,
  whole: unknown,
  files: ReturnType<typeof filesOf>,
): unknown {
  const extra = [...fields.keys()];
  const kind = action.body?.kind;
  if (
    extra.length > 0 &&
    (whole !== undefined || kind === undefined || kind === ActionBodyKind.File)
  )
    throw new TendbError(
      `${action.name} doesn't take ${extra.join(', ')}${whole === undefined ? '' : ' beside `body`'}. ` +
        `See action ${action.name}`,
    );
  if (kind === undefined || kind === ActionBodyKind.File) {
    if (whole !== undefined) throw new TendbError(`${action.name} takes no fields in a body.`);
    const [file] = files;
    return file === undefined ? undefined : new FileBody(file.path);
  }
  const body = whole === undefined ? Object.fromEntries(fields) : whole;
  if (kind === ActionBodyKind.Json) return body;
  if (!isFields(body)) throw new TendbError(`${action.name} takes its fields as an object.`);
  const text = Object.entries(body).flatMap(([name, value]) =>
    textParts(name, value).map((part) => [name, part] as const),
  );
  return new FormBody(text, files);
}

/** The request an input object makes: its ids go in the path, its query fields after it, the rest in the body. */
function requestOf(action: ActionDto, line: Line, deps: CommandDeps) {
  const given = inputOf(line, deps);
  const fields = new Map(isFields(given) ? Object.entries(given) : []);
  const inBody = new Set(fieldsOf(action.body?.schema).map((field) => field.name));
  let whole: unknown = isFields(given) ? undefined : given;
  const take = (name: string): unknown => {
    const value = fields.get(name);
    fields.delete(name);
    return value;
  };
  if (fields.has('body') && !inBody.has('body')) whole = take('body');
  // Sent as a field like any other, so an action with no place for it refuses the line and never runs.
  if (line.dryRun) {
    if (whole === undefined) fields.set('dryRun', true);
    else if (isFields(whole)) whole = { ...whole, dryRun: true };
    else throw new TendbError(`${action.name} takes --dry-run only with a body that is an object.`);
  }

  const ids = new Map<string, string>();
  const query = new URLSearchParams();
  const queryNames = fieldsOf(action.query).map((field) => field.name);
  for (const param of action.params) {
    const value = take(param);
    if (Array.isArray(value)) throw new TendbError(`${param} takes one value, not a list.`);
    for (const part of textParts(param, value)) ids.set(param, part);
  }
  for (const name of queryNames)
    if (!inBody.has(name)) for (const part of textParts(name, take(name))) query.append(name, part);
  const inInput = new Set(query.keys());
  for (const [name, value] of line.ids) {
    if (action.params.includes(name)) {
      if (ids.has(name)) throw new TendbError(`${name} is given twice.`);
      ids.set(name, value);
    } else if (queryNames.includes(name)) {
      if (inInput.has(name)) throw new TendbError(`${name} is given twice.`);
      query.append(name, value);
    } else
      throw new TendbError(
        `${action.name} has no id ${name}. It has: ${[...action.params, ...queryNames].join(', ') || 'none'}`,
      );
  }

  const files = filesOf(action, line, deps);
  const [file] = files;
  if (file && namesFile(action) && !query.has('name')) query.set('name', basename(file.path));
  const path = pathOf(action, ids);
  const search = query.toString();
  return {
    method: action.method,
    path: search === '' ? path : `${path}?${search}`,
    body: bodyOf(action, fields, whole, files),
  };
}

/** Where `--out` saves: a new file in a folder that is there, checked before the action runs. */
function newFile(deps: CommandDeps, path: string): string {
  const at = resolve(deps.cwd, path);
  const found = (each: string): boolean => {
    try {
      deps.realpath(each);
      return true;
    } catch {
      return false;
    }
  };
  if (found(at)) throw new TendbError(`${path} is there already: --out writes only a new file.`);
  if (!found(dirname(at))) throw new TendbError(`${path}: there is no such folder.`);
  return at;
}

const AsksFirst = z.object({
  error: z.literal('confirm'),
  message: z.string(),
  goes: z.array(z.string()),
  code: z.string(),
});
const Refused = z.object({ message: z.string() });
const Invalid = z.object({ issues: z.array(z.object({ path: z.string(), message: z.string() })) });

/** A word as a shell takes it back whole. */
const quoted = (word: string): string =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

/** The same line with this code in place of any it had. */
function confirming(args: readonly string[], code: string): string {
  const at = args.indexOf(CONFIRM_FLAG);
  const rest = at === -1 ? args : args.filter((_, i) => i !== at && i !== at + 1);
  return ['node tendb.mjs do', ...rest.map(quoted), CONFIRM_FLAG, quoted(code)].join(' ');
}

/** Why the daemon did not do it, in its own words. */
function refusal(args: readonly string[], line: Line, answered: Answered): TendbError {
  const text = textOf(answered.bytes);
  const answer = parseJson(text);
  const asks = AsksFirst.safeParse(answer);
  if (answered.status === 409 && asks.success) {
    const { message, goes, code } = asks.data;
    return new TendbError(
      [
        message,
        ...goes.map((each) => `- ${each}`),
        `Nothing has changed. To go ahead, run this${line.input === BESIDE ? ' with the same input' : ''}:`,
        confirming(args, code),
      ].join('\n'),
      answered.status,
    );
  }
  const refused = Refused.safeParse(answer);
  const invalid = Invalid.safeParse(answer);
  const why = refused.success
    ? refused.data.message
    : invalid.success
      ? invalid.data.issues
          .map((issue) => `\n- ${issue.path || '(body)'}: ${issue.message}`)
          .join('')
      : text;
  return new TendbError(
    `${line.name} failed with ${String(answered.status)}: ${why}`,
    answered.status,
  );
}

const inKB = (bytes: number): string => `${String(Math.ceil(bytes / 1024))} KB`;

/** Prints an answer that is JSON, cut when it is long. An answer of other bytes is only told of. */
function printAnswer(deps: CommandDeps, action: ActionDto, bytes: Uint8Array): void {
  // An answer to a change can't be had by sending the change again.
  const again = action.reads
    ? 'Run it again with --out <path>'
    : 'The action has run, so do not send it again for this: another time, give --out <path>';
  if (bytes.length === 0) {
    deps.out('Done.');
    return;
  }
  const answer = parseJson(textOf(bytes));
  if (answer === undefined) {
    const told = `The answer is ${inKB(bytes.length)} that is not JSON. ${again} to save it.`;
    if (action.reads) throw new TendbError(told);
    deps.out(told);
    return;
  }
  const text = new TextEncoder().encode(JSON.stringify(answer, null, 2));
  if (text.length <= PRINTED_MAX_BYTES) {
    deps.out(textOf(text));
    return;
  }
  // `stream` leaves out a character the cut went through.
  deps.out(new TextDecoder().decode(text.subarray(0, PRINTED_MAX_BYTES), { stream: true }));
  deps.out(
    `Cut here: the first ${inKB(PRINTED_MAX_BYTES)} of ${inKB(text.length)}. ${again} to keep it whole.`,
  );
}

/** Runs one of the app's actions. It changes something when the action does. */
export async function doCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const line = lineOf(args);
  if (line.out !== undefined) deps.beforeChange?.('do --out');
  const action = await actionNamed(deps, line.name);
  if (!action.reads) deps.beforeChange?.(action.name);
  if (line.dryRun && !action.dryRun)
    throw new TendbError(`${action.name} has no dry run, so nothing was sent.`);
  const request = requestOf(action, line, deps);
  const out = line.out === undefined ? null : newFile(deps, line.out);
  const answered = await deps.exchange({
    ...request,
    ...(line.confirm === undefined ? {} : { headers: { [CONFIRM_HEADER]: line.confirm } }),
  });
  if (!succeeded(answered)) throw refusal(args, line, answered);
  if (out === null) {
    printAnswer(deps, action, answered.bytes);
    return;
  }
  try {
    deps.writeNew(out, answered.bytes);
  } catch (e) {
    throw new TendbError(
      `${action.name} went through, but its answer could not be saved to ${out}: ` +
        (e instanceof Error ? e.message : String(e)),
    );
  }
  deps.out(`Saved ${inKB(answered.bytes.length)} to ${out}`);
}
