import { SPECS, usageOf, type CommandName } from './command-specs';
import { COMMAND_NAMES, isCommandName, unknownCommand } from './commands';
import { NOTES } from './notes/index';
import type { SkillVersionRead } from './skill-version';

// What the CLI says about itself. It reads nothing but the skill's own VERSION, so it answers with no app,
// project or token, and it never runs a command.

/** The shape of `help --json`; it goes up when a field is renamed or removed. */
const LIST_FORMAT = 1;
const RUN = 'node tendb.mjs';
const HELP = 'help [<command>] [--json]';
const HELP_FLAG = '--help';
const JSON_FLAG = '--json';
const VERSION_FLAG = '--version';
const DISCOVERY_WORDS: ReadonlySet<string> = new Set(['help', HELP_FLAG, VERSION_FLAG]);

const versionText = ({ version, state }: SkillVersionRead): string =>
  version ?? `unknown (VERSION ${state})`;

function entryOf(name: CommandName) {
  const spec = SPECS[name];
  return {
    name,
    usage: usageOf(name),
    effect: spec.effect,
    writesWhen: spec.writesWhen ?? null,
    summary: spec.summary,
    options: (spec.options ?? []).map(([option, meaning]) => ({ name: option, meaning })),
    aliasOf: spec.aliasOf ?? null,
    aliases: COMMAND_NAMES.filter((other) => SPECS[other].aliasOf === name),
  };
}

function listing(names: readonly CommandName[], version: SkillVersionRead): string {
  return JSON.stringify(
    {
      format: LIST_FORMAT,
      skillVersion: version.version,
      skillVersionState: version.state,
      run: `${RUN} <usage>`,
      discovery: [HELP, '<command> --help', VERSION_FLAG],
      commands: names.map(entryOf),
    },
    null,
    2,
  );
}

function indexText(version: SkillVersionRead): string {
  const width = Math.max(...COMMAND_NAMES.map((name) => name.length));
  return [
    `usage: ${RUN} <command> [arguments]`,
    `skill version ${versionText(version)}: a digest of this installed skill, not what the 10db server runs`,
    'read: reads only. action: changes something. conditional: reads unless its help says when it writes.',
    '',
    ...COMMAND_NAMES.map((name) => {
      const { effect, summary } = SPECS[name];
      return `${name.padEnd(width)}  ${effect.padEnd('conditional'.length)}  ${summary}`;
    }),
    '',
    `${RUN} help <command> (or <command> ${HELP_FLAG}): signature, options, fields and examples`,
    `${RUN} help ${JSON_FLAG}: the same list as JSON`,
    `${RUN} ${VERSION_FLAG}: the skill version`,
  ].join('\n');
}

function commandText(name: CommandName): string {
  const entry = entryOf(name);
  const width = Math.max(0, ...entry.options.map((option) => option.name.length));
  const notes = NOTES[name];
  return [
    `usage: ${RUN} ${entry.usage}`,
    `effect: ${entry.effect}${entry.writesWhen === null ? '' : `; writes when ${entry.writesWhen}`}`,
    entry.summary,
    ...(entry.aliases.length > 0 ? [`also: ${entry.aliases.join(', ')}`] : []),
    ...(entry.options.length > 0
      ? ['', ...entry.options.map((o) => `  ${o.name.padEnd(width)}  ${o.meaning}`)]
      : []),
    ...(notes === undefined ? [] : ['', ...notes]),
  ].join('\n');
}

/**
 * `--help` among a command's arguments, unless it is one word of a longer free-text note. `--json` beside it
 * says how to answer, so it is no word of a note.
 */
function asksForHelp(name: CommandName, args: readonly string[]): boolean {
  const from = SPECS[name].noteFrom ?? args.length;
  const note = args.slice(from).filter((arg) => arg !== JSON_FLAG);
  return args.slice(0, from).includes(HELP_FLAG) || (note.length === 1 && note[0] === HELP_FLAG);
}

/**
 * What a command line that asks about the CLI is answered with; null when it asks for a command to run.
 * Throws `UnknownCommandError` for help on a name the CLI doesn't have.
 */
export function discover(argv: readonly string[], version: SkillVersionRead): string | null {
  const [first, ...rest] = argv;
  if (first === undefined) return null;
  if (first === VERSION_FLAG && rest.length === 0) return versionText(version);
  const json = rest.includes(JSON_FLAG);
  const aboutCli =
    first === 'help' || first === HELP_FLAG || (first === VERSION_FLAG && rest.includes(HELP_FLAG));
  if (aboutCli) {
    // Help on the discovery words themselves is the index, which describes them.
    const [name, ...extra] = rest.filter((arg) => arg !== JSON_FLAG && !DISCOVERY_WORDS.has(arg));
    if (name === undefined) return json ? listing(COMMAND_NAMES, version) : indexText(version);
    if (!isCommandName(name) || extra.length > 0) throw unknownCommand([name, ...extra].join(' '));
    return json ? listing([name], version) : commandText(name);
  }
  if (!isCommandName(first) || !asksForHelp(first, rest)) return null;
  return json ? listing([first], version) : commandText(first);
}
