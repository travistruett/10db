import { WorkspaceMode, type ProjectDto } from '@10db/contracts';
import { Button, Group, Text, Tooltip } from '@mantine/core';
import { useState } from 'react';
import { useMoveOpenTasks, useOpenTaskMovePreview, useTasks } from '../../daemon/queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { SettingRow } from './setting-row';

const plural = (n: number): string => (n === 1 ? '1 task' : `${String(n)} tasks`);
const stays = (n: number): string => `${String(n)} ${n === 1 ? 'stays' : 'stay'}`;

/**
 * Move Open Tasks: puts the project's open tasks where its saved Where Tasks Work says. It answers from the
 * daemon's dry run, so what it offers is what the move would do; a task with work in the folder or a
 * copy, or one placed by hand, stays, with the reason on hover. Hidden when nothing would move.
 */
export function MoveOpenTasksRow({
  project,
  dirty,
}: {
  readonly project: ProjectDto;
  readonly dirty: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const preview = useOpenTaskMovePreview(project.id, project.workspaceMode);
  const move = useMoveOpenTasks(project.id);
  const tasks = useTasks(project.id);
  const answer = preview.data;
  if (answer === undefined || answer.moved.length === 0) return null;
  const target =
    project.workspaceMode === WorkspaceMode.Worktree ? 'Separate Copies' : 'Your Folder';
  const titles = new Map((tasks.data ?? []).map((t) => [t.id, t.title]));
  const stayed = answer.stayed.length;
  const summary = `Move ${plural(answer.moved.length)} to ${target}${stayed > 0 ? `; ${stays(stayed)}` : ''}`;
  const reasons = answer.stayed.map((s) => `${titles.get(s.taskId) ?? 'A task'}: ${s.reason}`);
  const close = (): void => {
    setAsking(false);
    move.reset();
  };
  return (
    <>
      <SettingRow
        label="Move Open Tasks"
        description={
          dirty ? (
            'Save first'
          ) : stayed > 0 ? (
            <Tooltip multiline w={320} label={reasons.join('\n')} position="bottom-start" withArrow>
              <Text span inherit>
                {summary}
              </Text>
            </Tooltip>
          ) : (
            summary
          )
        }
      >
        <Group justify="flex-end">
          <Button
            variant="default"
            disabled={dirty}
            onClick={() => {
              setAsking(true);
            }}
          >
            Move
          </Button>
        </Group>
      </SettingRow>
      <ConfirmModal
        opened={asking}
        title="Move Open Tasks"
        confirmLabel="Move"
        loading={move.isPending}
        error={move.error?.message ?? null}
        onCancel={close}
        onConfirm={() => {
          move.mutate(undefined, { onSuccess: close });
        }}
      >
        {`${summary}? A task keeps its place when its work is already in the folder or a copy, when it is running, or when you placed it yourself.`}
      </ConfirmModal>
    </>
  );
}
