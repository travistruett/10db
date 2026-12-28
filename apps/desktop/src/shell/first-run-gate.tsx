import type { ProjectDto } from '@10db/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useDaemonStatus } from '../daemon/provider';
import { FirstRun } from '../views/first-run/first-run';
import { useSelectedProject } from './selected-project';

/**
 * The first run in place of the frame while 10db has no project, in the window and on the phone. It takes over only
 * once the list has loaded empty on a live connection; while it loads, or the daemon connects or reconnects, the
 * frame shows (the title row's pill says it is reconnecting). It also stays while it shows the checklist of the
 * project it just added.
 */
export function FirstRunGate({
  children,
  beside,
}: {
  /** The frame. */
  readonly children: ReactNode;
  /** What the first run, which has no frame, still shows over itself. */
  readonly beside?: ReactNode;
}): ReactNode {
  const status = useDaemonStatus();
  const { projects, select } = useSelectedProject();
  const navigate = useNavigate();
  const [created, setCreated] = useState<ProjectDto | null>(null);
  if (
    created === null &&
    !(status.kind === 'connected' && projects.isSuccess && projects.data.length === 0)
  )
    return children;
  return (
    <>
      <FirstRun
        created={created}
        onCreated={(project) => {
          select(project.id);
          setCreated(project);
        }}
        onDone={() => {
          setCreated(null);
          void navigate({ to: '/board' });
        }}
      />
      {beside}
    </>
  );
}
