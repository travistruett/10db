import { createHash } from 'node:crypto';
import { matchesGlob } from 'node:path';
import {
  AppUrl,
  AreaDef,
  areaGlobCovers,
  AreaName,
  AreaRole,
  areaRolesProblem,
  AreaRoute,
  isUnshownFile,
  judgePageRoute,
  pageAreaRoutes,
  PageLabel,
  pageRouteLoads,
  pagesShowing,
  PathPattern,
  ScreensMatrix,
  TaskDto,
  TaskId,
} from '@10db/contracts';
import { z } from 'zod';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { AppUnreachableError, TendbError } from './errors';
import { loads, previewOf } from './pages-preview';
import { projectsNamed } from './project-ref';
import { readJson } from './read-json';
import { repoPath } from './repo-path';
import { readOwnTask } from './task-progress';

const USAGE = usageOf('pages');

/**
 * All this command reads of a project, and so all it can print: a project's commands, sign-in and
 * account never reach it.
 */
const PagesProject = z.object({
  id: z.string(),
  name: z.string(),
  appUrl: AppUrl.nullable(),
  screens: ScreensMatrix.nullable().default(null),
  readySelector: z.string().nullable().default(null),
  areas: z.array(AreaDef),
});
type PagesProject = z.infer<typeof PagesProject>;

const ProposedPage = z.strictObject({
  name: AreaName,
  globs: z.array(PathPattern).min(1),
  role: z.literal(AreaRole.Page),
  route: AreaRoute,
  label: PageLabel.optional(),
});

/** What an after makes of a change to one file. */
const After = {
  MatchedPage: 'matched_page',
  NamedPagesFallback: 'named_pages_fallback',
  None: 'none',
} as const;
type After = (typeof After)[keyof typeof After];

/** All that `--task` reads of a task: nothing else in the answer gets past it. */
const TaskAreas = TaskDto.pick({ id: true, projectId: true }).extend({
  areas: z.array(AreaName).refine((names) => new Set(names).size === names.length),
});

const PREDICTION =
  "A prediction from current settings and this task's named areas, with the --file and --route given here. It is no record of pictures, changed files, sign-in, whether the task can be pictured or a recorded story: pictures <taskId> shows what was recorded.";

const UNREADABLE_PROJECTS =
  'The 10db app answered its projects in a form this skill does not read.';

const SAVE_STEP =
  "Nothing is saved. To save this page the builder adds it in the project's Settings › Areas (Add Area: Name, Paths, Kind Page, Route, Label) and saves; the save can still refuse it, for instance when it would remove an area a running task holds.";

const NOTES = [
  'An eligible route is not a picture: this does not check that the app answers, that sign-in works, that the step may report pages, that a pass turn is open, that a separate copy runs an app, or that fewer than four routes are already named.',
  'A page whose route has a parameter gives no before or after from that route alone: report the route with the parameter filled in.',
  '"after" reads one file. named_pages_fallback means the pages the task names, at most four, and only when no changed file falls in a page whose route loads.',
] as const;

interface Request {
  readonly ref: string;
  readonly files: readonly string[];
  readonly routes: readonly string[];
  readonly propose: string | null;
  readonly expect: string | null;
  readonly preview: boolean;
  /** The areas a previewed task names, in its order. */
  readonly areas: readonly string[];
  /** A task whose named areas the preview reads, in place of `areas`. */
  readonly task: TaskId | null;
}

function requestOf(args: readonly string[]): Request {
  const usage = new TendbError(`usage: ${USAGE}`);
  let ref: string | undefined;
  const files: string[] = [];
  const routes: string[] = [];
  let propose: string | null = null;
  let expect: string | null = null;
  let preview = false;
  const areas: string[] = [];
  let task: TaskId | null = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (!arg.startsWith('--')) {
      if (ref !== undefined) throw usage;
      ref = arg;
      continue;
    }
    if (arg === '--preview') {
      if (preview) throw usage;
      preview = true;
      continue;
    }
    const value = args[i + 1];
    if (value === undefined || value.startsWith('--')) throw usage;
    i += 1;
    if (arg === '--file') files.push(repoPath(value, '--file'));
    else if (arg === '--route') routes.push(value);
    else if (arg === '--area') areas.push(areaName(value, areas));
    else if (arg === '--propose' && propose === null) propose = value;
    else if (arg === '--expect' && expect === null) expect = value;
    else if (arg === '--task' && task === null) task = taskId(value);
    else throw usage;
  }
  if (!ref) throw usage;
  if (areas.length > 0 && !preview) throw new TendbError(`--area takes --preview: ${USAGE}`);
  if (task !== null && !preview) throw new TendbError(`--task takes --preview: ${USAGE}`);
  if (task !== null && (areas.length > 0 || propose !== null))
    throw new TendbError(`--task takes no --area or --propose: ${USAGE}`);
  return { ref, files, routes, propose, expect, preview, areas, task };
}

function taskId(given: string): TaskId {
  const parsed = TaskId.safeParse(given);
  if (!parsed.success) throw new TendbError("--task takes a task's ID (tsk_…)");
  return parsed.data;
}

function areaName(given: string, before: readonly string[]): string {
  if (!AreaName.safeParse(given).success)
    throw new TendbError(
      `--area takes an area's name; ${JSON.stringify(given)} is not an area name`,
    );
  if (before.includes(given)) throw new TendbError(`--area ${given} is given twice`);
  return given;
}

/** The one project this names, chosen as every read chooses it, from a parse that keeps the narrow view. */
async function projectOf(deps: CommandDeps, ref: string): Promise<PagesProject> {
  const parsed = z.array(PagesProject).safeParse(await deps.api('GET', '/projects'));
  if (!parsed.success)
    throw new TendbError(
      `GET /projects answered something this skill doesn't understand: ${parsed.error.message}`,
    );
  const projects = parsed.data;
  const named = projectsNamed(projects, ref);
  const listed = (found: readonly PagesProject[]) =>
    found.map((p) => `${p.name} (${p.id})`).join(', ');
  const [only, ...others] = named;
  if (!only) throw new TendbError(`No project ${ref}. Projects: ${listed(projects)}`);
  if (others.length > 0)
    throw new TendbError(
      `"${ref}" names ${String(named.length)} projects: ${listed(named)}. Use the id.`,
    );
  return only;
}

/**
 * `projectOf` for `--task`, whose refusals are fixed words: no server's message and no project's name or
 * ID reaches the output.
 */
async function taskProjectOf(deps: CommandDeps, ref: string): Promise<PagesProject> {
  let raw: unknown;
  try {
    raw = await deps.api('GET', '/projects');
  } catch (e) {
    if (e instanceof AppUnreachableError || !(e instanceof TendbError)) throw e;
    if (e.status === null) throw new TendbError(UNREADABLE_PROJECTS);
    throw new TendbError(
      `The 10db app could not answer the project read (${String(e.status)}).`,
      e.status,
    );
  }
  const parsed = z.array(PagesProject).safeParse(raw);
  if (!parsed.success) throw new TendbError(UNREADABLE_PROJECTS);
  const [only, ...others] = projectsNamed(parsed.data, ref);
  if (!only) throw new TendbError('No project has that ID or name.');
  if (others.length > 0) throw new TendbError('More than one project has that name. Use the id.');
  // The resolver takes the first row of an ID, and areas are chosen by name: a repeat of either leaves
  // no one set of settings to predict from.
  const idRepeats = parsed.data.filter((p) => p.id === only.id).length > 1;
  if (idRepeats || new Set(only.areas.map((a) => a.name)).size !== only.areas.length)
    throw new TendbError(
      "The 10db app listed that project's ID or one of its area names twice, so there is no prediction.",
    );
  return only;
}

/** The named areas of one task of this project, in its order, each one the settings still have. */
async function taskOf(deps: CommandDeps, id: TaskId, project: PagesProject) {
  const task = await readOwnTask(id, deps, TaskAreas);
  if (task.projectId !== project.id) throw new TendbError(`Task ${id} is not in this project.`);
  if (task.areas.some((name) => !project.areas.some((a) => a.name === name)))
    throw new TendbError(
      `Task ${id} names an area the project's current settings no longer have, so there is no prediction.`,
    );
  return { taskId: task.id, areas: task.areas };
}

/** Changes when anything this command judges by changes, so a later read can say the result is stale. */
const digestOf = (p: PagesProject): string =>
  createHash('sha256')
    .update(JSON.stringify([p.appUrl, p.screens, p.readySelector, p.areas]))
    .digest('hex')
    .slice(0, 12);

/** Names fold as the Mac's file system folds them, where 10db runs. */
const covers = (path: string, glob: string): boolean =>
  areaGlobCovers(path, glob, {
    matchesGlob,
    fold: (text) => text.normalize('NFC').toLowerCase(),
  });

/** The project's areas with the proposed page in place of the area of its name, when 10db would take them. */
function withProposal(deps: CommandDeps, file: string, areas: readonly AreaDef[]) {
  const refused = (problems: readonly string[]) =>
    new TendbError(`The proposed page doesn't fit 10db's page rules:\n- ${problems.join('\n- ')}`);
  const parsed = ProposedPage.safeParse(readJson(deps, file));
  if (!parsed.success)
    throw refused(parsed.error.issues.map((i) => `${i.path.join('.') || 'page'}: ${i.message}`));
  const page: AreaDef = parsed.data;
  const replaces = areas.find((a) => a.name === page.name) ?? null;
  const merged = replaces ? areas.map((a) => (a === replaces ? page : a)) : [...areas, page];
  const problem = areaRolesProblem(merged);
  if (problem !== null) throw refused([problem]);
  return { areas: merged, proposal: { page, replaces, saved: false, saveStep: SAVE_STEP } };
}

function fileReport(appUrl: PagesProject['appUrl'], areas: readonly AreaDef[], path: string) {
  const covering = areas.filter((a) => a.globs.some((g) => covers(path, g)));
  const named = (role: AreaRole) => covering.filter((a) => a.role === role).map((a) => a.name);
  const afterOf = (): After => {
    if (appUrl === null) return After.None;
    if (pagesShowing(areas, [path], covers).some(loads)) return After.MatchedPage;
    return !isUnshownFile(path) && areas.some((a) => a.role === AreaRole.Page && loads(a))
      ? After.NamedPagesFallback
      : After.None;
  };
  return { path, pages: named(AreaRole.Page), shared: named(AreaRole.Shared), after: afterOf() };
}

function routeReport(appUrl: PagesProject['appUrl'], areas: readonly AreaDef[], route: string) {
  const judged = judgePageRoute(appUrl, pageAreaRoutes(areas), route);
  if ('refusal' in judged)
    return {
      route,
      eligible: false,
      loads: null,
      page: null,
      beforeFromPageRoute: false,
      reason: judged.refusal,
    };
  const area = areas.find((a) => a.role === AreaRole.Page && a.route === judged.areaRoute);
  return {
    route,
    eligible: true,
    loads: judged.page,
    page: area?.name ?? null,
    beforeFromPageRoute: pageRouteLoads(judged.areaRoute),
    reason: null,
  };
}

/**
 * Says what a project's page settings make of files and routes, and of one proposed page. It reads the
 * projects, and one task's areas with `--task`, and judges with the daemon's own rules
 * (`@10db/contracts`); it writes nothing.
 */
export async function pagesCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const request = requestOf(args);
  const project = await (request.task === null ? projectOf : taskProjectOf)(deps, request.ref);
  const digest = digestOf(project);
  if (request.expect !== null && request.expect !== digest)
    throw new TendbError(
      `The project's page settings changed (expected ${request.expect}, now ${digest}). Run pages again before relying on an earlier result.`,
    );
  const proposed =
    request.propose === null ? null : withProposal(deps, request.propose, project.areas);
  const areas = proposed?.areas ?? project.areas;
  const unknown = request.areas.find((name) => !areas.some((a) => a.name === name));
  if (unknown !== undefined)
    throw new TendbError(`No area ${unknown}. Areas: ${areas.map((a) => a.name).join(', ')}`);
  const task = request.task === null ? null : await taskOf(deps, request.task, project);
  const out = {
    project: { id: project.id, name: project.name },
    settingsDigest: digest,
    appUrl: project.appUrl,
    capture: {
      viewports: project.screens?.viewports ?? null,
      themes: project.screens?.themes ?? null,
      readySelector: project.readySelector,
    },
    pages: areas
      .filter((a) => a.role === AreaRole.Page)
      .map((a) => ({
        name: a.name,
        label: a.label ?? null,
        route: a.route ?? null,
        globs: a.globs,
        routeLoads: loads(a),
      })),
    shared: areas
      .filter((a) => a.role === AreaRole.Shared)
      .map((a) => ({ name: a.name, globs: a.globs })),
    ...(request.files.length > 0
      ? { files: request.files.map((f) => fileReport(project.appUrl, areas, f)) }
      : {}),
    ...(request.routes.length > 0
      ? { routes: request.routes.map((r) => routeReport(project.appUrl, areas, r)) }
      : {}),
    ...(proposed ? { proposal: proposed.proposal } : {}),
    ...(task ? { prediction: { ...task, note: PREDICTION } } : {}),
    ...(request.preview
      ? {
          preview: previewOf({
            appUrl: project.appUrl,
            areas,
            taskAreas: task?.areas ?? request.areas,
            files: request.files,
            routes: request.routes,
            covers,
          }),
        }
      : {}),
    notes: NOTES,
  };
  deps.out(JSON.stringify(out, null, 2));
}
