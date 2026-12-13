import { FlagTakes, OWN_PARSER, SPECS, usageOf, type CommandName } from './command-specs';
import { TendbError } from './errors';

const HELP_FLAG = '--help';

/**
 * A word read as an option: one starting `--`, or a dash before a letter. A word holding a space is prose,
 * however it starts, and so are `-` and `-5`.
 */
export const isOption = (word: string): boolean =>
  !/\s/u.test(word) && /^-(?:-|[A-Za-z])/u.test(word);

/**
 * Refuses a line its command would not read as typed: an option it does not take, one given twice or without
 * its value, or too few or too many arguments. It runs before the command reads a file or calls the app, and
 * checks nothing for a command that only reads.
 */
export function checkArguments(name: CommandName, args: readonly string[]): void {
  const spec = SPECS[name];
  if (spec.accepts === undefined || spec.accepts === OWN_PARSER) return;
  const { min, max, flags = {} } = spec.accepts;
  const refuse = (why: string): never => {
    throw new TendbError(`${why}. usage: ${usageOf(name)}`);
  };
  // `--help` stays a word of a note that says something besides it.
  const noteFrom = spec.noteFrom ?? args.length;
  const helpIsProse = args.slice(noteFrom).some((word) => word !== HELP_FLAG);
  const given = new Set<string>();
  let operands = 0;
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i] ?? '';
    if (!isOption(word) || (word === HELP_FLAG && i >= noteFrom && helpIsProse)) {
      operands += 1;
      continue;
    }
    const takes = Object.hasOwn(flags, word) ? flags[word] : undefined;
    if (takes === undefined) refuse(`Unsupported option ${word}`);
    if (takes !== FlagTakes.Repeated && given.has(word)) refuse(`${word} is given twice`);
    given.add(word);
    if (takes === FlagTakes.Nothing) continue;
    const value = args[i + 1];
    if (value === undefined || isOption(value)) refuse(`${word} takes a value`);
    i += 1;
  }
  if (operands < min) refuse('Missing argument');
  if (max !== null && operands > max) refuse('Too many arguments');
}
