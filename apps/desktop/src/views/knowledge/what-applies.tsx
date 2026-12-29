import {
  KnowledgeItemKind,
  TaskId,
  TaskStatus,
  WorkStage,
  counted,
  type AppliedRecord,
  type AppliesQuery,
  type ProjectPartsDto,
  type ProjectViewDto,
  type TaskStage,
} from '@10db/contracts';
import { Badge, Button, Group, SegmentedControl, Select, Stack, Text } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { useApplies, type RecordRef } from '../../daemon/knowledge-queries';
import { useTasks } from '../../daemon/queries';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { STAGE_LABELS } from './applies-to';
import { ALL_RECORDS, partAt } from './knowledge-places';
import { KindBadge, OpenRecordText } from './knowledge-table';
import { PlaceSelect } from './place-select';
import classes from './what-applies.module.css';

/** A task asked about, at one of its steps. */
export interface AskedTask {
  readonly task: TaskId;
  readonly stage: TaskStage;
}

const STAGES: readonly TaskStage[] = [WorkStage.Planning, WorkStage.Building, WorkStage.Reviewing];
const isStage = (value: string): value is TaskStage => STAGES.some((stage) => stage === value);

/** A group is cut to its first few, so the groups below it stay in reach. */
const SHOWN_FIRST = 8;
/** The most tasks the field lists at once; typing finds the rest. */
const TASKS_LISTED = 40;

/** One group of records, each with why it is there. */
function Records({
  title,
  about,
  records,
  onTrace,
  openId,
}: {
  readonly title: string;
  readonly about: string;
  readonly records: readonly AppliedRecord[];
  readonly onTrace: (record: RecordRef) => void;
  readonly openId: string | null;
}) {
  const [all, setAll] = useState(false);
  if (records.length === 0) return null;
  const shown = all ? records : records.slice(0, SHOWN_FIRST);
  return (
    <Stack gap="xs" component="section" aria-label={title} className={classes['group'] ?? ''}>
      <Stack gap={2}>
        <Group gap="xs" align="baseline">
          <Text fw={600} size="md">
            {title}
          </Text>
          <Text size="sm" c="dimmed">
            {records.length}
          </Text>
        </Group>
        <Text size="sm" c="dimmed">
          {about}
        </Text>
      </Stack>
      <Stack gap={0}>
        {shown.map((record) => {
          const open = (): void => {
            onTrace({ kind: record.kind, id: record.id });
          };
          return (
            <Group
              key={record.id}
              className={classes['row'] ?? ''}
              data-keeps-drawer
              {...(record.id === openId ? { 'data-open': true } : {})}
              wrap="nowrap"
              align="flex-start"
              justify="space-between"
              onClick={open}
            >
              <Stack gap={2} miw={0} flex={1}>
                <OpenRecordText label={record.words} onOpen={open}>
                  <Text size="sm" lineClamp={2}>
                    {record.words}
                  </Text>
                </OpenRecordText>
                <Text size="xs" c="dimmed" lineClamp={2}>
                  {record.because}
                </Text>
              </Stack>
              {record.kind === KnowledgeItemKind.Decision ? (
                <Badge size="sm" variant="light" color="gray">
                  Decision
                </Badge>
              ) : (
                <KindBadge kind={record.principleKind} />
              )}
            </Group>
          );
        })}
      </Stack>
      {shown.length < records.length ? (
        <Button
          variant="default"
          fullWidth
          rightSection={<IconChevronDown size={16} stroke={1.5} />}
          onClick={() => {
            setAll(true);
          }}
        >
          {`Show All ${String(records.length)}`}
        </Button>
      ) : null}
    </Stack>
  );
}

/** The groups for what was asked, or a line that says why there are none. */
function Answer({
  project,
  asked,
  onTrace,
  openId,
}: {
  readonly project: ProjectViewDto;
  readonly asked: AppliesQuery | null;
  readonly onTrace: (record: RecordRef) => void;
  readonly openId: string | null;
}) {
  const { data, error } = useApplies(project.id, asked);
  const line = (words: ReactNode): ReactNode => (
    <Text size="sm" c="dimmed">
      {words}
    </Text>
  );
  if (asked === null)
    return line(
      'Choose a folder, a file or a task to see which principles and decisions its agents get, and why.',
    );
  if (error !== null) return line(`Couldn’t read what applies: ${error.message}`);
  if (!data)
    return (
      <PageLoading shape={PageLoadingShape.Lines} rows={6} label="Loading what applies here" />
    );
  if (!data.found) return line(`${project.name} has no folder or file by that path.`);
  const ofTask = 'task' in asked;
  // Keyed by what was asked, so a group opened whole for one place starts short at the next.
  const key = JSON.stringify(asked);
  const group = { onTrace, openId };
  const nothing =
    data.applies.length + data.might.length + data.hidden.length + data.leftOut.length === 0;
  return (
    <Stack gap="lg" key={key}>
      {nothing ? line('No principle or decision is for this work yet.') : null}
      <Records
        {...group}
        title="Applies"
        about={ofTask ? 'Quoted in the briefing.' : 'Surely for work here.'}
        records={data.applies}
      />
      <Records
        {...group}
        title="Might Apply"
        about={
          ofTask
            ? 'Quoted in the briefing with what it is meant for, since 10db can’t tell yet.'
            : 'It depends on the files, the kind of work or the step.'
        }
        records={data.might}
      />
      <Records
        {...group}
        title="Hidden"
        about="A more specific rule on the same topic stands in for it."
        records={data.hidden}
      />
      <Records
        {...group}
        title="Left Out for Space"
        about="For this task, but the briefing was full. The agent can still look it up."
        records={data.leftOut}
      />
      <Text size="xs" c="dimmed">
        {ofTask
          ? `${counted(data.searchOnly, 'more record')} could apply but ${data.searchOnly === 1 ? 'is' : 'are'} not close to this task’s words, so the agent gets ${data.searchOnly === 1 ? 'it' : 'them'} only by a search.`
          : `${counted(data.searchOnly, 'more record')} for the whole project ${data.searchOnly === 1 ? 'reaches' : 'reach'} an agent only when its task’s words match or it searches.`}{' '}
        {`${String(data.elsewhere)} ${data.elsewhere === 1 ? 'is' : 'are'} for other work.`}
      </Text>
    </Stack>
  );
}

/**
 * What an agent gets for a folder or file, or for a task at one of its steps, each record with why. The daemon
 * answers with the code that builds the briefing.
 */
export function WhatApplies({
  project,
  tree,
  place,
  onPlace,
  task,
  onTask,
  onTrace,
  openId,
}: {
  readonly project: ProjectViewDto;
  /** Null until the parts are read, or when they can't be. */
  readonly tree: ProjectPartsDto | null;
  readonly place: string;
  readonly onPlace: (place: string) => void;
  readonly task: AskedTask | null;
  readonly onTask: (task: AskedTask | null) => void;
  readonly onTrace: (record: RecordRef) => void;
  readonly openId: string | null;
}) {
  const tasks = (useTasks(project.id).data ?? []).filter((t) => t.status !== TaskStatus.Cancelled);
  const path = partAt(place);
  const choice = (status: TaskStatus) =>
    tasks.filter((t) => t.status === status).map((t) => ({ value: t.id, label: t.title }));
  return (
    <Stack p="md" gap="lg">
      <Group align="flex-end" gap="sm">
        {tree === null ? null : (
          <PlaceSelect
            project={project}
            tree={tree}
            // With none, the field leaves out the whole project, which is no place to ask about.
            records={[]}
            label="Folder or File"
            placeholder="Find one, or paste a path"
            w={280}
            place={task !== null || path === null ? ALL_RECORDS : place}
            onPlace={onPlace}
          />
        )}
        <Select
          label="Or a Task"
          placeholder="Find a task"
          w={280}
          searchable
          clearable
          clearButtonProps={{ 'aria-label': 'Clear the task' }}
          limit={TASKS_LISTED}
          nothingFoundMessage="No task by that name"
          data={[
            { group: 'Open', items: choice(TaskStatus.Open) },
            { group: 'Finished', items: choice(TaskStatus.Done) },
          ]}
          value={task?.task ?? null}
          onChange={(next) => {
            onTask(
              next === null
                ? null
                : { task: TaskId.parse(next), stage: task?.stage ?? WorkStage.Building },
            );
          }}
        />
        {task === null ? null : (
          <SegmentedControl
            aria-label="At what step"
            value={task.stage}
            onChange={(stage) => {
              if (isStage(stage)) onTask({ ...task, stage });
            }}
            data={STAGES.map((stage) => ({ value: stage, label: STAGE_LABELS[stage] }))}
          />
        )}
      </Group>
      <Answer
        // A place's answer never stands in under a task's words, or the other way round, while the next is read.
        key={task === null ? 'place' : 'task'}
        project={project}
        asked={task ?? (path === null ? null : { path })}
        onTrace={onTrace}
        openId={openId}
      />
    </Stack>
  );
}
