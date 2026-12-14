import { BoardStatus, listReachSearch, ProjectId, TaskRowDto, TaskStatus } from '@10db/contracts';
import { z } from 'zod';
import { isOption } from './command-arguments';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { AppUnreachableError, TendbError } from './errors';
import { clean } from './local-paths';
import { parkedOf } from './parked';
import { projectsNamed } from './project-ref';

/** The shape `tasks` prints; it goes up when a field is renamed or removed. */
const TASKS_FORMAT = 1;
/** The most matches one answer lists; `total` counts them all. */
const MAX_MATCHES = 20;
const UNREADABLE = 'The 10db app answered tasks in a form this skill does not read.';

/** Enough of every project to choose one. */
const Projects = z.array(z.looseObject({ id: ProjectId, name: z.string() }));

/**
 * The task list of one project. A row's shape drops what it does not name, so what a row says of itself is read
 * first: another project, or a settled task that is not done, is not an answer to trust. A row need say neither.
 */
export function rowsOf(project: ProjectId) {
  const ownProject = z.literal(project).optional();
  const said = z.union([
    z.looseObject({
      projectId: ownProject,
      settled: z.literal(true),
      status: z.literal(TaskStatus.Done).optional(),
      boardStatus: z.literal(BoardStatus.Done).optional(),
    }),
    z.looseObject({ projectId: ownProject, settled: z.literal(false).optional() }),
  ]);
  return z.array(
    z
      .unknown()
      .refine((row) => said.safeParse(row).success)
      .pipe(TaskRowDto),
  );
}

interface Lookup {
  readonly ref: string;
  readonly title: string;
  readonly all: boolean;
}

/** The line as typed, or the usage: each flag once, one project and a title that is not blank. */
function lookupOf(args: readonly string[]): Lookup {
  const refuse = (): never => {
    throw new TendbError(`usage: ${usageOf('tasks')}`);
  };
  const refs: string[] = [];
  let title: string | undefined;
  let all = false;
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i] ?? '';
    if (word === '--all') {
      if (all) refuse();
      all = true;
    } else if (word === '--title') {
      const value = args[i + 1];
      if (title !== undefined || value === undefined || isOption(value)) refuse();
      title = value;
      i += 1;
    } else if (isOption(word)) {
      refuse();
    } else {
      refs.push(word);
    }
  }
  const [ref, ...extra] = refs;
  if (ref === undefined || ref.trim() === '' || extra.length > 0) return refuse();
  if (title === undefined || title.trim() === '') return refuse();
  return { ref, title, all };
}

/** Fixed words for each way a read can fail: a server's body or message is never shown. */
function refusalOf(e: TendbError): TendbError {
  if (e instanceof AppUnreachableError) return e;
  switch (e.status) {
    case 401:
      return new TendbError('10db refused the token (401). Restart the app or rerun.', 401);
    case 409:
      return new TendbError(
        "This 10db-task skill isn't the one this 10db app ships. Restart 10db to update it.",
        409,
      );
    case null:
      return new TendbError(UNREADABLE);
    default:
      return new TendbError('The 10db app could not answer the tasks read.', e.status);
  }
}

/** A list read whole, with no ID on two of its rows. */
export async function readList<Row extends { id: string }>(
  deps: CommandDeps,
  path: string,
  schema: z.ZodType<Row[]>,
): Promise<Row[]> {
  let raw: unknown;
  try {
    raw = await deps.api('GET', path);
  } catch (e) {
    if (e instanceof TendbError) throw refusalOf(e);
    throw e;
  }
  const rows = schema.safeParse(raw);
  if (!rows.success || new Set(rows.data.map((row) => row.id)).size !== rows.data.length) {
    throw new TendbError(UNREADABLE);
  }
  return rows.data;
}

function matchOf(row: TaskRowDto) {
  // A settled row is a task done and merged, which is what both states say.
  const states =
    row.settled === true
      ? { status: TaskStatus.Done, boardStatus: BoardStatus.Done }
      : { status: row.status, boardStatus: row.boardStatus };
  const boardColumnId = row.settled === true ? undefined : row.boardColumnId;
  return {
    id: row.id,
    title: clean(row.title),
    ...states,
    parked: parkedOf({ ...states, boardColumnId }),
    workstreamId: row.workstreamId ?? null,
  };
}

/**
 * The tasks of one project whose title holds the text, as JSON: open ones, or with `--all` the whole history.
 * The text is literal and its case is ignored; only the title is matched. One read of the project list and one
 * of the task list, and nothing is printed unless both read whole. The list never holds a removed task. Reads
 * only.
 */
export async function tasksCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const { ref, title, all } = lookupOf(args);
  const [project, ...others] = projectsNamed(await readList(deps, '/projects', Projects), ref);
  if (!project) throw new TendbError('No project has that ID or name. Run context to list them.');
  if (others.length > 0) {
    throw new TendbError('More than one project has that name. Give the ID, as context lists it.');
  }
  const reach = listReachSearch({ history: all });
  const rows = await readList(deps, `/projects/${project.id}/tasks${reach}`, rowsOf(project.id));
  const wanted = title.toLowerCase();
  const found = rows
    .filter((row) => row.title.toLowerCase().includes(wanted))
    .map(matchOf)
    // The default list also holds recent finished tasks.
    .filter((match) => all || match.status === TaskStatus.Open)
    // IDs are ordered by when they were made, so this is oldest first.
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const answer = {
    format: TASKS_FORMAT,
    project: { id: project.id, name: project.name },
    scope: all ? 'all' : 'open',
    total: found.length,
    truncated: found.length > MAX_MATCHES,
    matches: found.slice(0, MAX_MATCHES),
  };
  deps.out(JSON.stringify(answer, null, 2));
}
