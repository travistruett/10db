import { NightReportDto, NightReportProject, NightReportRoot } from '@10db/contracts';
import { z } from 'zod';
import { isOption } from './command-arguments';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { TendbError } from './errors';
import { onlyProjectByRef } from './project-ref';

const USAGE = usageOf('report');

/** What each flag takes after it; null for a flag that stands alone. */
const FLAGS: ReadonlyMap<string, string | null> = new Map([
  ['--since', 'a date'],
  ['--until', 'a date'],
  ['--project', 'a project id or name'],
  ['--json', null],
  ['--save', null],
]);

/**
 * What a scoped read prints of a project's figures. It names each field, so the title, card and free-text
 * fields of the report stay out, along with any field the report gains later.
 */
const ScopedFigures = NightReportProject.pick({
  delivery: true,
  groups: true,
  verifiedLandings: true,
  unverifiedLandings: true,
  lead: true,
  loopFiledRuns: true,
  loopFiledRunsWithoutRoot: true,
  falseSuccesses: true,
  checkFailures: true,
  lanes: true,
}).extend({ roots: z.array(NightReportRoot.omit({ title: true })) });

/** What the scoped read can and can't say, in the output itself so a reader without the guide has it too. */
const LIMITS =
  'A verified landing is about checks on the landed change: it does not show the change works in ' +
  'production, that every Linear criterion was reviewed, or what GitHub says now, as nothing is polled ' +
  'for this read. A merge with no recorded merge time is counted in no night. planSharePercent counts only ' +
  'Claude sessions a plan meter measured, so a 0 or low figure does not show little use. ' +
  'checkFailurePercent is 0 when no check ran. report is null when the night report has no run created in ' +
  'this window, no root outcome and no active lane for the project, so an earlier run that only waited ' +
  'is not shown.';

/** Each flag's value, `''` for one that stands alone; refuses whatever could be read two ways. */
function flagsOf(args: readonly string[]): ReadonlyMap<string, string> {
  const refuse = (why: string): never => {
    throw new TendbError(`${why}. usage: ${USAGE}`);
  };
  const flags = new Map<string, string>();
  const words = args[Symbol.iterator]();
  for (const flag of words) {
    const takes = FLAGS.get(flag);
    if (takes === undefined) refuse(`Unknown argument ${flag}`);
    if (flags.has(flag)) refuse(`${flag} is given twice`);
    let value = '';
    if (typeof takes === 'string') {
      const next = words.next().value;
      if (next === undefined || next === '' || next.startsWith('--') || isOption(next))
        refuse(`${flag} takes ${takes}`);
      else value = next;
    }
    flags.set(flag, value);
  }
  if (flags.has('--project') !== flags.has('--json'))
    refuse('--project and --json go together: JSON is one project’s figures');
  if (flags.has('--project') && flags.has('--save'))
    refuse('--save writes the whole report to a file; a --project read never writes');
  return flags;
}

async function nightReport(deps: CommandDeps, query: URLSearchParams): Promise<NightReportDto> {
  const text = query.toString();
  const path = text === '' ? '/night-report' : `/night-report?${text}`;
  const parsed = NightReportDto.safeParse(await deps.api('GET', path));
  if (!parsed.success)
    throw new TendbError(
      `GET ${path} answered something this skill doesn't understand: ${parsed.error.message}`,
    );
  return parsed.data;
}

/**
 * Prints the night report for a window: the last night (19:00 to 08:00 local; before 08:00, the night still
 * running, up to now) by default; a date is local midnight, and `--until <date>` includes that day. The whole
 * report prints as Markdown, and `--save` also has the daemon write the file and say where. `--project` with
 * `--json` prints that project's figures alone, once every read has answered. Reads only, unless `--save` is given.
 */
export async function reportCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const flags = flagsOf(args);
  const query = new URLSearchParams();
  const since = flags.get('--since');
  const until = flags.get('--until');
  if (since !== undefined) query.set('since', since);
  if (until !== undefined) query.set('until', until);

  const ref = flags.get('--project');
  if (ref === undefined) {
    if (flags.has('--save')) query.set('save', 'true');
    const report = await nightReport(deps, query);
    deps.out(report.markdown);
    if (report.path !== null) deps.out(`Saved to ${report.path}`);
    return;
  }

  const { id, name } = await onlyProjectByRef(deps, ref);
  const report = await nightReport(deps, query);
  const found = report.projects.find((project) => project.projectId === id);
  deps.out(
    JSON.stringify(
      {
        format: 1,
        since: report.since,
        until: report.until,
        generatedAt: report.generatedAt,
        limits: LIMITS,
        project: { id, name },
        report: found === undefined ? null : ScopedFigures.parse(found),
      },
      null,
      2,
    ),
  );
}
