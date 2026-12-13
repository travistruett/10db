import { NightReportDto } from '@10db/contracts';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { TendbError } from './errors';

const USAGE = usageOf('report');

/** The value after `flag`, or undefined when the flag is not given. */
function flagValue(args: readonly string[], flag: string): string | undefined {
  const at = args.indexOf(flag);
  if (at < 0) return undefined;
  const value = args[at + 1];
  if (value === undefined || value.startsWith('--'))
    throw new TendbError(`${flag} takes a date. usage: ${USAGE}`);
  return value;
}

/**
 * Prints the night report for a window as Markdown: the last night (19:00 to 08:00 local; before 08:00, the night
 * still running, up to now) by default; a date is local midnight, and `--until <date>` includes that day. `--save` also
 * has the daemon write the file and say where. Reads only, unless `--save` is given.
 */
export async function reportCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const unknown = args.filter(
    (a, i) => !a.startsWith('--') && !(args[i - 1] === '--since' || args[i - 1] === '--until'),
  );
  if (
    unknown.length > 0 ||
    args.some((a) => a.startsWith('--') && a !== '--since' && a !== '--until' && a !== '--save')
  )
    throw new TendbError(`usage: ${USAGE}`);
  const query = new URLSearchParams();
  const since = flagValue(args, '--since');
  const until = flagValue(args, '--until');
  if (since !== undefined) query.set('since', since);
  if (until !== undefined) query.set('until', until);
  if (args.includes('--save')) query.set('save', 'true');
  const text = query.toString();
  const path = text === '' ? '/night-report' : `/night-report?${text}`;
  const parsed = NightReportDto.safeParse(await deps.api('GET', path));
  if (!parsed.success)
    throw new TendbError(
      `GET ${path} answered something this skill doesn't understand: ${parsed.error.message}`,
    );
  deps.out(parsed.data.markdown);
  if (parsed.data.path !== null) deps.out(`Saved to ${parsed.data.path}`);
}
