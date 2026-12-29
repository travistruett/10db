import {
  AreaRole,
  copyStartCommand,
  PassLackKind,
  pageLabel,
  type PassLackDto,
  type PassStartDto,
  type PassStartPageDto,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import {
  findOpenPass,
  folderAreaHolder,
  getProject,
  getTask,
  getWorkstreamRow,
  type DbReader,
} from '@10db/db';
import { noRouteReason } from '../folders';
import type { Git } from '../git';
import { offeredModels } from '../routing';
import { readStepPlanInputs } from '../team';
import { mapAtMost } from '../map-at-most';

// Workbench spec §4.2: what Start Pass says before it starts. It reads the project and the rows, and
// writes nothing; the open refuses again whatever changed since.

export interface PassStartDeps {
  readonly db: DbReader;
  readonly git: Git;
  /** Includes an immediately runnable proved draft, when the project has one. */
  readonly appProject?: (project: ProjectDto) => ProjectDto;
  /** Whether the project's gate is seen to call Docker, read from its committed base. */
  readonly gateCallsDocker: (project: ProjectDto) => Promise<boolean>;
}

/** The most page-history reads that run at once, so a project with many pages spawns few gits. */
const HISTORY_READS_AT_ONCE = 8;

/** Why a pass can't open now, as a code beside the words the picker shows. */
const PassStartRefusal = {
  NoPageArea: 'no_page_area',
  PassOpen: 'pass_open',
} as const;

/** The first of what refuses the project a pass from its rows, in the order opening checks them. */
function rowRefusal(db: DbReader, project: ProjectDto): PassStartDto['refusal'] {
  if (!project.areas.some((a) => a.role === AreaRole.Page))
    return {
      code: PassStartRefusal.NoPageArea,
      message: `${project.name} has no page area; mark the areas that are pages in Settings › Areas and hazards first`,
    };
  const open = findOpenPass(db, project.id);
  if (open)
    return {
      code: PassStartRefusal.PassOpen,
      message: `"${open.name}" is still ${open.state.toLowerCase()} in the UI Workbench for ${project.name}`,
    };
  return null;
}

/** What the project lacks for a pass, each said above the button; none of them refuses it. */
async function lacksOf(deps: PassStartDeps, project: ProjectDto): Promise<PassLackDto[]> {
  const lacks: PassLackDto[] = [];
  if (
    !project.sandboxDocker &&
    project.gateCommand !== null &&
    (await deps.gateCallsDocker(project))
  )
    lacks.push({ kind: PassLackKind.DockerOff });
  if (project.appUrl === null && copyStartCommand(deps.appProject?.(project) ?? project) === null)
    lacks.push({ kind: PassLackKind.NoAppUrl });
  if (project.changedCheckCommand === null) lacks.push({ kind: PassLackKind.NoChangedCheck });
  return lacks;
}

/** The task holding the page in Your folder, by its title; null while none does. */
function holderOf(db: DbReader, project: ProjectDto, area: string): PassStartPageDto['heldBy'] {
  const holder = folderAreaHolder(db, project.id, area);
  if (holder === undefined) return null;
  const task = getTask(db, getWorkstreamRow(db, holder).taskId);
  return { taskId: task.id, title: task.title };
}

/**
 * The tracked files the reason a page has no route is read from: none when every page has one, or
 * before the first commit.
 */
async function filesForReasons(
  git: Git,
  project: ProjectDto,
  pages: ProjectDto['areas'],
): Promise<string[]> {
  if (pages.every((page) => page.route !== undefined)) return [];
  return git.filesAt(project.repoPath, 'HEAD').catch(() => []);
}

/**
 * The picker's page areas, each with its route (or why it has none), its last committed change and the
 * task holding it; what the project lacks; and the first reason a pass can't open now, or null. Reads only.
 */
export function passStartPreview(deps: PassStartDeps, projectId: ProjectId): Promise<PassStartDto> {
  // One operation shares the checkout's trust check between every git call below, instead of each
  // call running it again.
  return deps.git.operation(() => readPreview(deps, projectId));
}

async function readPreview(deps: PassStartDeps, projectId: ProjectId): Promise<PassStartDto> {
  const project = getProject(deps.db, projectId);
  const pages = project.areas.filter((a) => a.role === AreaRole.Page);
  const rowReason = rowRefusal(deps.db, project);
  const [lastChanged, lacks, files] = await Promise.all([
    mapAtMost(pages, HISTORY_READS_AT_ONCE, (page) =>
      deps.git.lastChangedAt(project.repoPath, page.globs),
    ),
    lacksOf(deps, project),
    filesForReasons(deps.git, project, pages),
  ]);
  return {
    pages: pages.map((page, i) => ({
      area: page.name,
      label: pageLabel(page),
      route: page.route ?? null,
      ...(page.route === undefined ? { noRouteReason: noRouteReason(page.globs, files) } : {}),
      lastChangedAt: lastChanged[i] ?? null,
      heldBy: holderOf(deps.db, project, page.name),
    })),
    lacks,
    offered: offeredModels(readStepPlanInputs(deps.db, project).profiles),
    refusal: rowReason,
  };
}
