import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  AreaRole,
  DesignCheckPurpose,
  ShapeMessageAuthor,
  ShapeMessageKind,
  ShapeReviewer,
  type Answerer,
  type AreaDef,
  type ProjectDto,
  type ShapeId,
  type ShapeProposalId,
} from '@10db/contracts';
import {
  insertDesignCheck,
  insertShapeMessage,
  listShapeAttachments,
  type DbReader,
  type ShapeAttachmentRow,
} from '@10db/db';
import type { StateStore } from '../events';
import { checkShotsOf, missingLines, type Pictures } from '../pictures';
import { isMockupRow, pictureOf } from './mockup-rows';
import { designReviewNote, type DesignReviewTask } from './policy';
import { rehearsalTasks, type RehearsalTask } from './review';
import type { ReviewerJob } from './reviewer-runs';

// Plan-in-sessions spec §4, "Design review": for each pending task that has a mock-up and a page area,
// an HTML mock-up is drawn to a picture (a picture mock-up already is one) and the page is shot as it is
// now, and the review turn is told where the pictures lie. The turn is queued only once they are taken.

/** One task a Design review reads: its mock-up, and the routes of its page areas. */
export interface DesignTarget {
  readonly task: RehearsalTask;
  readonly mockup: ShapeAttachmentRow;
  readonly routes: readonly string[];
}

/** The page areas' routes a task names, each once. */
function pageRoutesOf(
  areas: readonly Pick<AreaDef, 'name' | 'role' | 'route'>[],
  taskAreas: readonly string[],
): string[] {
  return [
    ...new Set(
      areas.flatMap((a) =>
        a.role === AreaRole.Page && a.route !== undefined && taskAreas.includes(a.name)
          ? [a.route]
          : [],
      ),
    ),
  ];
}

/**
 * The pending tasks a Design review reads: each with a mock-up (the approved one, else the newest, HTML or
 * picture) and at least one page area with a route; narrowed to some proposals when the builder chose them.
 */
export function designTargets(
  db: DbReader,
  shapeId: ShapeId,
  areas: readonly Pick<AreaDef, 'name' | 'role' | 'route'>[],
  proposalIds?: readonly ShapeProposalId[],
): DesignTarget[] {
  const mockups = listShapeAttachments(db, shapeId).filter(isMockupRow);
  return rehearsalTasks(db, shapeId)
    .filter((t) => proposalIds === undefined || proposalIds.includes(t.proposalId))
    .flatMap((task) => {
      const routes = pageRoutesOf(areas, task.areas);
      const mine = mockups.filter((a) => a.key === task.taskKey);
      const mockup = mine.findLast((a) => a.approvedAt !== null) ?? mine.at(-1);
      return routes.length === 0 || mockup === undefined ? [] : [{ task, mockup, routes }];
    });
}

/** The project's `DESIGN.md` as its checkout holds it at the root, or null when it has none. */
export function designMdPath(project: Pick<ProjectDto, 'repoPath'>): string | null {
  const path = join(project.repoPath, 'DESIGN.md');
  return existsSync(path) ? path : null;
}

export interface DesignReviewDeps {
  readonly state: StateStore;
  readonly pictures: Pick<Pictures, 'shootNow' | 'drawMockup'>;
  /** The plan's folder, which the session and its reviewers read. */
  readonly planFilesDir: (shapeId: ShapeId) => string;
}

/** Copies a picture into the plan's folder, which a session reads, and answers its path there. */
function intoPlanFolder(dir: string, sha256: string, from: string): string {
  const folder = join(dir, 'design');
  mkdirSync(folder, { recursive: true });
  const to = join(folder, `${sha256}.png`);
  if (!existsSync(to)) copyFileSync(from, to);
  return to;
}

/** The picture of one target's mock-up: where the session reads it, or why there is none. */
async function mockupPictureOf(
  deps: DesignReviewDeps,
  shapeId: ShapeId,
  project: ProjectDto,
  mockup: ShapeAttachmentRow,
): Promise<{
  readonly path: string | null;
  /** The drawn PNG's hash, which names it under `screens/`; a dropped picture has none there. */
  readonly sha256: string | null;
  readonly missing: readonly string[];
}> {
  if (mockup.kind === 'image') {
    // A dropped picture already lies in the plan's folder, under the extension its bytes are.
    const picture = pictureOf(deps.state.db, shapeId, mockup);
    return picture === null
      ? { path: null, sha256: null, missing: ['the mock-up’s picture is gone'] }
      : { path: picture.file.storedPath, sha256: null, missing: [] };
  }
  const drawn = await deps.pictures.drawMockup(project.id, mockup.body);
  return 'sha256' in drawn
    ? {
        path: intoPlanFolder(deps.planFilesDir(shapeId), drawn.sha256, drawn.path),
        sha256: drawn.sha256,
        missing: [],
      }
    : { path: null, sha256: null, missing: [`the mock-up could not be drawn: ${drawn.missing}`] };
}

/**
 * Takes the pictures for each target, keeps one design check per task, and queues the review note with
 * where the pictures are. The page's shots are taken once for every route the targets share. With `separate`,
 * the note starts no turn, and the answer is the job of the design reviewer session 10db starts. `press` says who
 * asked, and refuses them in the write that stores the note.
 */
export async function runDesignReview(
  deps: DesignReviewDeps,
  shapeId: ShapeId,
  project: ProjectDto,
  targets: readonly DesignTarget[],
  say: (line: string) => void,
  separate: boolean,
  press: { readonly by: Answerer; readonly refuse: () => void },
): Promise<ReviewerJob> {
  const routes = [...new Set(targets.flatMap((t) => t.routes))];
  const taken = await deps.pictures.shootNow({
    projectId: project.id,
    routes,
    purpose: DesignCheckPurpose.PlanReview,
    say,
  });
  const dir = deps.planFilesDir(shapeId);
  const designMd = designMdPath(project);
  const read: DesignReviewTask[] = [];
  for (const target of targets) {
    const mockup = await mockupPictureOf(deps, shapeId, project, target.mockup);
    const shots = checkShotsOf(target.routes, taken);
    deps.state.write((ctx) =>
      insertDesignCheck(ctx, {
        projectId: project.id,
        shapeId,
        taskId: null,
        attachmentId: target.mockup.id,
        purpose: DesignCheckPurpose.PlanReview,
        mockupSha256: mockup.sha256,
        shots,
        designMdPath: designMd,
      }),
    );
    read.push({
      effortKey: target.task.effortKey,
      taskKey: target.task.taskKey,
      text: target.task.text,
      mockup: mockup.path,
      shots: taken.shots
        .filter((s) => target.routes.includes(s.route))
        .map((s) => ({ route: s.route, path: intoPlanFolder(dir, s.sha256, s.path) })),
      missing: [...mockup.missing, ...missingLines(target.routes, taken)],
    });
  }
  const { note, instruction, brief } = designReviewNote(read, designMd);
  // Where 10db starts the reviewer itself the note only records the press: it starts no turn of the plan's session.
  deps.state.write((ctx) => {
    // Taking the pictures took a while, and the session's access may have changed under it.
    press.refuse();
    insertShapeMessage(ctx, shapeId, {
      author: ShapeMessageAuthor.Note,
      kind: ShapeMessageKind.DesignReview,
      body: note,
      ...(separate ? {} : { prompt: instruction }),
      askedBy: press.by,
    });
  });
  return {
    slot: ShapeReviewer.Design,
    brief,
    effortKeys: [...new Set(read.map((t) => t.effortKey))],
    tasks: read.map((t) => ({ effortKey: t.effortKey, taskKey: t.taskKey, hash: null })),
  };
}
