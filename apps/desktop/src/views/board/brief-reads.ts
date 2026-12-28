import type { BatchDto, TaskDto, WorkstreamSummaryDto } from '@10db/contracts';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { useState } from 'react';
import { useTaskEvalCoverage } from '../../daemon/evals-queries';
import { useGoals } from '../../daemon/goal-queries';
import { useTaskLinearPosts } from '../../daemon/linear-queries';
import { useQuestionRoutes } from '../../daemon/people';
import { useOpenChecks } from '../../daemon/open-check-queries';
import { useTaskPlanContext } from '../../daemon/plan-record-queries';
import { useDaemon } from '../../daemon/provider';
import { useWorkstream } from '../../daemon/queries';
import { useTaskRadarFinding } from '../../daemon/radar-queries';
import { useTaskScreens } from '../../daemon/screen-queries';
import { useShapeOf, useShapeView } from '../../daemon/shape-queries';
import { useShipTogether } from '../../daemon/ship-together-queries';
import { workstreamSkipsQuery } from '../../daemon/skip-queries';
import { useTaskPreview } from '../../daemon/task-preview-queries';
import { useTaskSession } from '../../daemon/task-session-queries';
import { useWatchpointHits } from '../../daemon/watchpoint-queries';
import { previewTaskOf } from './use-try-it';

/** Whether a read has answered for the first time. One that failed counts: nothing waits for its retries. */
export function answered(read: Pick<UseQueryResult, 'isLoading' | 'failureCount'>): boolean {
  return !read.isLoading || read.failureCount > 0;
}

/**
 * Whether the reads that decide which lines a task's Brief has are all in, so its lines are drawn once, together. A
 * line drawn as its own read came back would push the ones under it down, and a press would land on another line.
 * It stays true once it is: a run that starts while the drawer is open adds its lines as they come.
 *
 * A line that reads something to know whether it shows is listed here with that read.
 */
export function useBriefRead(
  task: TaskDto,
  batch: BatchDto | undefined,
  run: WorkstreamSummaryDto | undefined,
  earlier: readonly WorkstreamSummaryDto[],
): boolean {
  const { client } = useDaemon();
  const shape = useShapeOf({ taskId: task.id });
  const skips = useQueries({
    queries: [run, ...earlier].map((one) => workstreamSkipsQuery(client, one?.id)),
  });
  const reads = [
    useTaskPreview(previewTaskOf(task, batch)),
    useWorkstream(run?.id),
    useWatchpointHits(run?.id),
    useTaskEvalCoverage(task.id),
    useTaskScreens(task.id),
    ...skips,
    useOpenChecks(task.id, task.workstreamId !== null),
    useShipTogether(task.id, task.workstreamId !== null),
    useGoals(task.goalId == null ? null : task.projectId),
    useTaskRadarFinding(task.id),
    useTaskLinearPosts(task.id),
    useQuestionRoutes(task.id),
    shape,
    useShapeView(shape.data?.shapeId ?? null),
    useTaskPlanContext(task.id),
    useTaskSession(task.id),
  ];
  const read = reads.every(answered);
  const [drawn, setDrawn] = useState(read);
  if (read && !drawn) setDrawn(true);
  return read || drawn;
}
