import {
  ActionBodyKind,
  ActionDto,
  ActionListDto,
  ActionWho,
  type ActionListItem,
} from '@10db/contracts';
import { read } from './checked-call';
import { isOption } from './command-arguments';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { TendbError } from './errors';
import { fieldsOf, meaningOf, shapeOf } from './schema-text';

// The app's own table of actions, read from the running daemon, so an action added to the app needs no change
// here. `do` (`do-command.ts`) runs one.

const JSON_FLAG = '--json';
const ALL_FLAG = '--all';
/** How many names a misspelled one is answered with. */
const NEAR = 12;

/**
 * An app from before the table: it answers the agents' token 403 for a route it doesn't have, and anyone else
 * 404. An app that has the table answers it to every agent.
 */
const olderApp = (error: unknown): boolean =>
  error instanceof TendbError && (error.status === 403 || error.status === 404);

/** The actions whose name or line holds every word; all of them for none. */
async function actionsMatching(deps: CommandDeps, words: readonly string[]) {
  const query = words.length === 0 ? '' : `?${String(new URLSearchParams({ q: words.join(' ') }))}`;
  try {
    return await read(deps, `/actions${query}`, ActionListDto);
  } catch (error) {
    if (olderApp(error))
      throw new TendbError('This 10db is older than this skill: restart 10db', 404);
    throw error;
  }
}

const areaOf = (name: string): string => name.split('.')[0] ?? name;

/** The action with exactly this name; a name the app doesn't have is answered with its area's names. */
export async function actionNamed(deps: CommandDeps, name: string): Promise<ActionDto> {
  try {
    return await read(deps, `/actions/${encodeURIComponent(name)}`, ActionDto);
  } catch (error) {
    if (!olderApp(error)) throw error;
  }
  const area = areaOf(name);
  const near = (await actionsMatching(deps, [area])).actions
    .map((action) => action.name)
    .filter((other) => areaOf(other) === area)
    .slice(0, NEAR);
  throw new TendbError(
    `No action is named ${name}. ${near.length === 0 ? '' : `In ${area}: ${near.join(', ')}. `}` +
      'Find one with actions <word>',
    404,
  );
}

/** The words of a line that takes only `flags`, each at most once; anything else is refused. */
function wordsAnd(
  command: 'actions' | 'action',
  args: readonly string[],
  flags: readonly string[],
): { words: string[]; has: (flag: string) => boolean } {
  const given = args.filter(isOption);
  if (given.some((flag) => !flags.includes(flag)) || new Set(given).size < given.length)
    throw new TendbError(`usage: ${usageOf(command)}`);
  return { words: args.filter((arg) => !isOption(arg)), has: (flag) => given.includes(flag) };
}

const print = (deps: CommandDeps, value: unknown): void => {
  deps.out(JSON.stringify(value, null, 2));
};

function itemLine(action: ActionListItem, width: number): string {
  const yours = action.who === ActionWho.Builder ? '  (only you)' : '';
  return `${action.name.padEnd(width)}  ${action.says}${yours}`;
}

/** Lists the app's actions that match some words, or its areas and how many each has. Reads only. */
export async function actionsCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const { words, has } = wordsAnd('actions', args, [ALL_FLAG, JSON_FLAG]);
  if (words.length > 0 && has(ALL_FLAG)) throw new TendbError(`usage: ${usageOf('actions')}`);
  const { format, actions } = await actionsMatching(deps, words);
  if (words.length > 0 || has(ALL_FLAG)) {
    const width = Math.max(0, ...actions.map((action) => action.name.length));
    if (has(JSON_FLAG)) print(deps, { format, actions });
    else if (actions.length > 0) deps.out(actions.map((a) => itemLine(a, width)).join('\n'));
    else deps.out('No action has all those words. Try fewer, or actions alone for the areas.');
    return;
  }
  const counts = new Map<string, number>();
  for (const { name } of actions) counts.set(areaOf(name), (counts.get(areaOf(name)) ?? 0) + 1);
  const areas = [...counts].map(([area, count]) => ({ area, actions: count }));
  if (has(JSON_FLAG)) {
    print(deps, { format, areas });
    return;
  }
  const width = Math.max(0, ...areas.map(({ area }) => area.length));
  for (const { area, actions: count } of areas) deps.out(`${area.padEnd(width)}  ${String(count)}`);
  deps.out('actions <word>... finds one; actions --all lists every one.');
}

/** The rows of a table of fields: the name, `?` when it may be left out, its shape and its meaning. */
function fieldRows(schema: unknown, without: readonly string[] = []): string[] {
  const fields = fieldsOf(schema).filter((field) => !without.includes(field.name));
  const label = (field: (typeof fields)[number]) => `${field.name}${field.required ? '' : '?'}`;
  const width = Math.max(0, ...fields.map((field) => label(field).length));
  return fields.map((field) =>
    [`  ${label(field).padEnd(width)}`, shapeOf(field.schema), meaningOf(field.schema)]
      .filter((part) => part !== '')
      .join('  '),
  );
}

/** What an action does to whoever calls it, one line each. */
function standing(action: ActionDto): string[] {
  const lines = [action.reads ? 'It only reads.' : 'It can change something.'];
  if (action.who === ActionWho.Builder)
    lines.push(`Only you can do this, in the 10db app: ${action.because ?? 'it is yours'}`);
  if (action.who === ActionWho.AskFirst)
    lines.push(
      'It asks first: the first call changes nothing, says what would go and gives the code to go ahead with.',
    );
  if (action.yours !== null) lines.push(`Not for an agent to send: ${action.yours}`);
  if (action.trims !== null) lines.push(`Left out of an agent's answer: ${action.trims}`);
  return lines;
}

/** Whether the action asks for the name of the file that is its whole body, which `do` fills in. */
export const namesFile = (action: ActionDto): boolean =>
  action.body?.kind === ActionBodyKind.File &&
  fieldsOf(action.query).some((field) => field.name === 'name');

/** The body's part of the text: its fields, and what to do when they can't be told from the ids. */
function bodyLines(action: ActionDto): string[] {
  const { body, params } = action;
  if (body === null) return [];
  if (body.kind === ActionBodyKind.File)
    return [
      `The body is a file: --file <path>${namesFile(action) ? ". `name` is the file's unless you give one" : ''}`,
    ];
  const files = body.files.map((field) => `  --file ${field}=<path>`);
  const own = fieldsOf(body.schema);
  const clash = own.filter((field) => params.includes(field.name)).map((field) => field.name);
  if (own.length === 0 && files.length === 0)
    return [`Body, under \`body\` in the input: ${shapeOf(body.schema)}`];
  return [
    'Fields:',
    ...fieldRows(body.schema, body.files),
    ...files,
    ...(clash.length === 0
      ? []
      : [`${clash.join(', ')} is an id too: put the body under \`body\``]),
  ];
}

/** A command line that runs it, with a name in brackets for each value to fill in. */
function exampleOf(action: ActionDto): string {
  const { body } = action;
  const own = fieldsOf(body?.schema);
  const query = fieldsOf(action.query).filter((f) => !(namesFile(action) && f.name === 'name'));
  const needed = [...query, ...own].some((field) => field.required);
  return [
    `node tendb.mjs do ${action.name}`,
    ...action.params.map((param) => `--id ${param}=<${param}>`),
    ...(needed ? ['<input.json>'] : own.length > 0 ? ['[<input.json>]'] : []),
    ...(body?.kind === ActionBodyKind.File ? ['--file <path>'] : []),
  ].join(' ');
}

/** Says what one action takes and does. Reads only. */
export async function actionCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const { words, has } = wordsAnd('action', args, [JSON_FLAG]);
  const [name, ...extra] = words;
  if (name === undefined || extra.length > 0) throw new TendbError(`usage: ${usageOf('action')}`);
  const action = await actionNamed(deps, name);
  if (has(JSON_FLAG)) {
    print(deps, { format: 1, ...action });
    return;
  }
  const query = fieldRows(action.query);
  deps.out(
    [
      `${action.name}: ${action.says}`,
      ...standing(action),
      ...(action.params.length === 0 ? [] : [`Ids: ${action.params.join(', ')}`]),
      ...(query.length === 0 ? [] : ['Query fields:', ...query]),
      ...bodyLines(action),
      ...(action.dryRun ? ['--dry-run checks it and writes nothing.'] : []),
      ...(action.who === ActionWho.Builder ? [] : [`Example: ${exampleOf(action)}`]),
    ].join('\n'),
  );
}
