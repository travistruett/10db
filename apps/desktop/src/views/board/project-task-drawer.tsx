import {
  Delivery,
  type ProjectViewDto,
  type TaskId,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import { DictationProject } from '../../conversation/dictated-field';
import { useEvalMarkers } from '../../daemon/evals-queries';
import {
  useBatches,
  useBoardColumns,
  useNamedReach,
  useTask,
  useTasks,
  useWorkstreams,
} from '../../daemon/queries';
import { answered } from './brief-reads';
import { withFixTaskTitles } from './ci-line';
import { boardRun } from './pass-page';
import { queuePlaces } from './queue-place';
import type { StartNote } from './start-note';
import { columnNameOf, TaskDrawer } from './task-drawer';

export interface ProjectTaskDrawerProps {
  readonly project: ProjectViewDto;
  readonly taskId: TaskId;
  /** Starts the task afresh, where the view that holds the drawer can say how the start went. */
  readonly onStart?: () => void;
  /** What a Start asked for from here has come to. */
  readonly startNote?: StartNote | null;
  /** Asks the holder's confirm before the run is cancelled. */
  readonly onCancelRun: (workstream: WorkstreamSummaryDto) => void;
  readonly onOpenWorkbench: () => void;
  /** Opens the task on the Board, from a view that is not the Board. */
  readonly onOpenBoard?: () => void;
  readonly onClose: () => void;
}

/**
 * A task's drawer from its project's reads alone, so the Board and Factory open the same drawer: the task,
 * its latest run and batch, its column's name, its place in line and the project's settings. Shows nothing
 * until the task is in the project's list and read whole, with its runs and batches.
 */
export function ProjectTaskDrawer({
  project,
  taskId,
  onStart,
  startNote = null,
  onCancelRun,
  onOpenWorkbench,
  onOpenBoard,
  onClose,
}: ProjectTaskDrawerProps) {
  // An old finished task is in no default list: it is named, and its batch comes with it.
  const reach = useNamedReach(project.id, [taskId]);
  const tasks = useTasks(project.id, reach).data ?? [];
  const columns = useBoardColumns(project.id).data ?? [];
  // The drawer lists the task's earlier runs too, which the run list keeps only for the latest run.
  const runs = useWorkstreams({ active: false }, { taskIds: [taskId] });
  const workstreams = runs.data ?? [];
  const batchRead = useBatches(project.id, reach);
  const batchList = batchRead.data ?? [];
  // The list's task has no description or criteria; the drawer shows and edits the task read whole.
  const task = useTask(taskId).data;
  const evals = useEvalMarkers(project.id).data?.tasks[taskId];
  if (task === undefined || !tasks.some((t) => t.id === taskId)) return null;
  if (!answered(runs) || !answered(batchRead)) return null;
  const workstreamById = new Map(workstreams.map((ws) => [ws.id, ws]));
  const batchById = new Map(batchList.map((b) => [b.id, b]));
  const ws = task.workstreamId ? workstreamById.get(task.workstreamId) : undefined;
  const { workstream, batch, closeFinishes } = boardRun(
    task,
    ws,
    ws?.batchId ? batchById.get(ws.batchId) : undefined,
  );
  // A CI fix batch finds the root that holds the pull request's required checks among all of them.
  const batches = withFixTaskTitles(batchList, workstreams);
  const place = workstream ? queuePlaces(workstreams, batchById).get(workstream.id) : undefined;
  const humanColumns = new Map(columns.map((c) => [c.id, c.name] as const));
  // Local delivery has no pull request to place.
  const pullRequests = project.delivery === Delivery.PullRequest;
  return (
    <DictationProject value={project.id}>
      <TaskDrawer
        key={task.id}
        task={task}
        columnName={columnNameOf(task, humanColumns, workstream)}
        peers={new Map(tasks.map((t) => [t.id, t]))}
        {...(workstream ? { workstream } : {})}
        {...(batch ? { batch } : {})}
        closeFinishes={closeFinishes}
        batches={batches}
        workstreams={workstreams}
        {...(place !== undefined ? { place } : {})}
        placementEditable={pullRequests || project.localCopies}
        gateCommand={project.gateCommand}
        accountId={project.accountId}
        autoStart={project.autoStart}
        {...(evals ? { evals } : {})}
        startNote={startNote}
        projectAreas={project.areas}
        {...(pullRequests ? { pullRequestBase: project.baseBranch } : {})}
        {...(onStart ? { onStart } : {})}
        onCancelRun={onCancelRun}
        onOpenWorkbench={onOpenWorkbench}
        {...(onOpenBoard ? { onOpenBoard } : {})}
        onClose={onClose}
      />
    </DictationProject>
  );
}
