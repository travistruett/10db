import {
  DEPS_HAZARD,
  Delivery,
  WorkspaceMode,
  type KindDto,
  type ProjectDto,
} from '@10db/contracts';

/** Where a new task is proposed to work, and why it is a separate copy when the rule says so. */
export interface PlacementProposal {
  readonly workspaceMode: WorkspaceMode;
  /** Stored with the task so it survives a later change to the project's isolate list; null when the rule didn't match. */
  readonly reason: string | null;
}

/** What a task is declared to touch: its areas (hazard names included) and the kinds it has. */
interface TaskTouches {
  readonly areas: readonly string[];
  /** The rows of the kinds the task names, in the builder's order. */
  readonly kinds: readonly Pick<KindDto, 'key' | 'label' | 'ownCopy'>[];
  /** What the caller asked for; it counts only for a task the rule doesn't match. */
  readonly workspaceMode?: WorkspaceMode | undefined;
}

type ProjectPlacement = Pick<
  ProjectDto,
  'delivery' | 'workspaceMode' | 'localCopies' | 'gateCommand'
> & {
  readonly isolate: readonly string[];
};

/** How the seeded kinds that ask for their own copy read after "touches"; any other kind reads as its label. */
const SEEDED_TOUCHED_NAME: Readonly<Record<string, string>> = {
  migration: 'migrations',
  dependency: 'dependencies',
};

function touchedName(kind: Pick<KindDto, 'key' | 'label'>): string {
  return SEEDED_TOUCHED_NAME[kind.key] ?? kind.label.trim();
}

/**
 * Where a task is proposed to work when it is made (task placement spec, P2). Every entry point that
 * builds a task asks here, so the same input gets the same answer: the builder MCP's `create_task`, an
 * accepted proposal and the task API.
 *
 * A task whose areas name an entry in the project's `isolate` list, or that has a kind whose work
 * needs its own copy (`ownCopy`), gets a separate copy and a stored reason, whatever the caller asked for:
 * only the builder overrides it, later, from the task's placement control. Any other task takes the
 * placement the caller named, else the project's default, with no reason. A project with local delivery
 * has separate copies only with copies on and a gate command, so otherwise its tasks are always shared.
 */
export function proposePlacement(project: ProjectPlacement, task: TaskTouches): PlacementProposal {
  const copies =
    project.delivery === Delivery.PullRequest ||
    (project.localCopies && project.gateCommand !== null);
  if (!copies) return { workspaceMode: WorkspaceMode.Shared, reason: null };
  // A local project's copy takes no work on the deps hazard (the start would send it to the folder), so
  // the rule never proposes one for it.
  if (project.delivery !== Delivery.PullRequest && task.areas.includes(DEPS_HAZARD))
    return { workspaceMode: WorkspaceMode.Shared, reason: null };
  const isolated = new Set(project.isolate);
  const touches = new Set<string>();
  for (const area of task.areas) if (isolated.has(area)) touches.add(area);
  for (const kind of task.kinds) if (kind.ownCopy) touches.add(touchedName(kind));
  if (touches.size > 0)
    return { workspaceMode: WorkspaceMode.Worktree, reason: `touches ${[...touches].join(', ')}` };
  const asked = task.workspaceMode ?? project.workspaceMode;
  return { workspaceMode: asked, reason: null };
}
