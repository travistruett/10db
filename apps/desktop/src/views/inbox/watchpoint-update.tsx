import type { TaskId, UpdateTask, WatchpointUpdate as WatchpointUpdateDto } from '@10db/contracts';
import { Accordion, Anchor, Button, Group, Modal, Stack, Text } from '@mantine/core';
import { DictatedTextarea, DictationProject } from '../../conversation/dictated-field';
import { IconAlertTriangle, IconEye } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useFileFix } from '../../daemon/updates-queries';
import { useWatchpointHits } from '../../daemon/watchpoint-queries';
import { useNow } from '../../shell/relative';
import { useSelectedProject } from '../../shell/selected-project';
import { HitFiles } from '../board/watchpoint-folds';
import { shortAgo } from '../factory/short-ago';
import { watchpointFocus } from '../settings/focus-target';
import { SettingsSectionKey } from '../settings/sections';
import { CardLinkButton } from './card-actions';
import { UpdatePage, useHasWindowPages } from './update-page';
import classes from './watchpoint-update.module.css';
import { useViewTask } from './view-task';

const filesWord = (n: number): string => `${String(n)} ${n === 1 ? 'file' : 'files'}`;

/** What a task changed under the watchpoint, as the run's reading kept it, which outlives the task's branch. */
function Changes({
  task,
  watchpoint,
  onClose,
}: {
  readonly task: UpdateTask;
  readonly watchpoint: WatchpointUpdateDto['watchpoint'];
  readonly onClose: () => void;
}) {
  const reading = useWatchpointHits(task.workstreamId);
  const hit = reading.data?.hits.find((h) => h.watchpoint.key === watchpoint.key);
  return (
    <Modal opened onClose={onClose} title={`${watchpoint.label} in ${task.title}`} size="xl">
      {reading.isPending ? (
        <Text size="sm" c="dimmed" role="status">
          Reading the changes
        </Text>
      ) : hit === undefined ? (
        <Text size="sm" c={reading.error === null ? 'dimmed' : 'red'}>
          {reading.error?.message ?? 'These changes are no longer kept. View Task has the rest.'}
        </Text>
      ) : (
        <HitFiles hit={hit} />
      )}
    </Modal>
  );
}

/** File a Fix, opened: what is wrong, in the builder's words, then the task it makes. */
function FixNote({
  task,
  watchpoint,
  onFiled,
  onCancel,
}: {
  readonly task: UpdateTask;
  readonly watchpoint: WatchpointUpdateDto['watchpoint'];
  readonly onFiled: (id: TaskId) => void;
  readonly onCancel: () => void;
}) {
  const [note, setNote] = useState('');
  const form = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const fix = useFileFix();
  // The whole form comes into view, not only the field that takes the focus.
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    form.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const file = (): void => {
    if (note.trim() === '' || fix.isPending) return;
    fix.mutate(
      { workstreamId: task.workstreamId, watchpoint: watchpoint.label, note },
      {
        onSuccess: ({ taskId }) => {
          onFiled(taskId);
        },
      },
    );
  };
  return (
    <Stack gap="xs" ref={form} style={{ scrollMarginBlock: 'var(--mantine-spacing-lg)' }}>
      <DictatedTextarea
        label="What needs fixing"
        description="The fix task gets this note."
        autosize
        minRows={2}
        maxRows={8}
        maxLength={4000}
        ref={field}
        value={note}
        error={fix.error?.message}
        onChange={(event) => {
          setNote(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            file();
          } else if (event.key === 'Escape') {
            event.stopPropagation();
            onCancel();
          }
        }}
      />
      <Group gap="xs">
        <Button size="xs" loading={fix.isPending} disabled={note.trim() === ''} onClick={file}>
          File the Fix
        </Button>
        <Button size="xs" variant="default" onClick={onCancel}>
          Cancel
        </Button>
      </Group>
    </Stack>
  );
}

function TaskChange({
  task,
  watchpoint,
}: {
  readonly task: UpdateTask;
  readonly watchpoint: WatchpointUpdateDto['watchpoint'];
}) {
  const [changesOpen, setChangesOpen] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [filed, setFiled] = useState<TaskId | null>(null);
  const viewTask = useViewTask();
  const more = task.fileCount - task.files.length;
  return (
    <Stack gap="sm">
      {task.concern === null && task.cleared === null ? null : (
        <Text
          size="sm"
          {...(task.concern === null ? { c: 'dimmed' } : {})}
          style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
        >
          <Text span inherit fw={600}>
            {task.concern === null ? 'Reviewer cleared it: ' : 'Reviewer: '}
          </Text>
          {task.concern ?? task.cleared}
        </Text>
      )}
      {task.files.length === 0 ? null : (
        <ul className={classes['files']} aria-label={`Files in ${task.title}`}>
          {task.files.map((file) => (
            <li key={file.path} className={classes['file']}>
              <span className={classes['path']} title={file.path}>
                {/* Set right to left so a long path keeps its end; the mark keeps its own order. */}
                <bdi>{file.path}</bdi>
              </span>
              <span className={classes['lines']}>
                {file.added === null
                  ? 'binary'
                  : `+${String(file.added)} −${String(file.removed ?? 0)}`}
              </span>
            </li>
          ))}
          {more > 0 ? <li className={classes['file']}>{`and ${String(more)} more`}</li> : null}
        </ul>
      )}
      {fixing ? (
        <FixNote
          task={task}
          watchpoint={watchpoint}
          onFiled={(id) => {
            setFixing(false);
            setFiled(id);
          }}
          onCancel={() => {
            setFixing(false);
          }}
        />
      ) : (
        <Group gap="xs">
          {task.files.length === 0 ? null : (
            <Button
              size="xs"
              variant="default"
              onClick={() => {
                setChangesOpen(true);
              }}
            >
              View Changes
            </Button>
          )}
          <Button
            size="xs"
            variant="default"
            onClick={() => {
              viewTask(task.taskId);
            }}
          >
            View Task
          </Button>
          {filed === null ? (
            <Button
              size="xs"
              variant="default"
              onClick={() => {
                setFixing(true);
              }}
            >
              File a Fix
            </Button>
          ) : (
            <Text size="sm" c="dimmed" role="status">
              Fix filed.{' '}
              <Anchor
                component="button"
                type="button"
                size="sm"
                onClick={() => {
                  viewTask(filed);
                }}
              >
                View the Fix
              </Anchor>
            </Text>
          )}
        </Group>
      )}
      {changesOpen ? (
        <Changes
          task={task}
          watchpoint={watchpoint}
          onClose={() => {
            setChangesOpen(false);
          }}
        />
      ) : null}
    </Stack>
  );
}

/** A watchpoint's matches in one project: a fold per task, newest first after any unread concern, the first one open. */
export function WatchpointUpdate({ update }: { readonly update: WatchpointUpdateDto }) {
  const now = useNow();
  const navigate = useNavigate();
  const { select } = useSelectedProject();
  const windowPages = useHasWindowPages();
  const { tasks, taskCount, watchpoint, projectId } = update;
  // What leads and what is open are decided once: reading the update, or a new match, moves and folds nothing.
  const [worried] = useState(
    () => new Set(tasks.filter((t) => t.unread && t.concern !== null).map((t) => t.taskId)),
  );
  const ordered = [
    ...tasks.filter((t) => worried.has(t.taskId)),
    ...tasks.filter((t) => !worried.has(t.taskId)),
  ];
  const [first] = useState(() => ordered[0]?.taskId ?? null);
  const earlier = taskCount - tasks.length;
  return (
    <UpdatePage
      update={update}
      icon={IconEye}
      kind="Watchpoint"
      sentence={watchpoint.why === '' ? null : watchpoint.why}
      projectId={projectId}
      start={[
        windowPages ? (
          <CardLinkButton
            label="Edit Watchpoint"
            onClick={() => {
              select(projectId);
              void navigate({
                to: '/settings/$section',
                params: { section: SettingsSectionKey.Watchpoints },
                search: { focus: watchpointFocus(watchpoint.key) },
              });
            }}
          />
        ) : null,
      ]}
    >
      <Accordion multiple variant="separated" defaultValue={first === null ? [] : [first]}>
        {ordered.map((task) => (
          <Accordion.Item key={task.taskId} value={task.taskId}>
            <Accordion.Control>
              <Group gap="xs" wrap="nowrap" pr="xs">
                {task.concern === null ? null : (
                  <IconAlertTriangle
                    size={16}
                    stroke={1.75}
                    aria-label="A reviewer has a concern"
                    style={{ flex: 'none', color: 'var(--mantine-color-yellow-text)' }}
                  />
                )}
                <Text size="sm" fw={500} lineClamp={2} style={{ flex: 1, minWidth: 0 }}>
                  {task.title}
                </Text>
                <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                  {[task.fileCount === 0 ? null : filesWord(task.fileCount), shortAgo(task.at, now)]
                    .filter((part) => part !== null)
                    .join(' · ')}
                </Text>
              </Group>
            </Accordion.Control>
            <Accordion.Panel>
              <DictationProject value={projectId}>
                <TaskChange task={task} watchpoint={watchpoint} />
              </DictationProject>
            </Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
      {earlier > 0 ? (
        <Text size="xs" c="dimmed">
          {`and ${String(earlier)} earlier ${earlier === 1 ? 'task' : 'tasks'} in the last 14 days`}
        </Text>
      ) : null}
    </UpdatePage>
  );
}
