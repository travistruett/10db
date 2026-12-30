import {
  CriterionCheck,
  CriterionState,
  type GoalId,
  type GoalSummaryDto,
  type ProjectId,
  type ProjectViewDto,
} from '@10db/contracts';
import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Container,
  Grid,
  Group,
  Menu,
  Spoiler,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import {
  IconArrowLeft,
  IconCircleCheck,
  IconCircleDashed,
  IconDots,
  IconPencil,
  IconTrash,
} from '@tabler/icons-react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { Markdown } from '../../conversation/markdown';
import { useQaChecklist } from '../../daemon/qa-checklist-queries';
import { useShapeOf } from '../../daemon/shape-queries';
import { ContentWidth } from '../../shell/content-width';
import { RaisedPanel } from '../../shell/raised-panel';
import { ScopeBadge } from '../../shell/scope-badge';
import { TitleRow } from '../../shell/title-row';
import { BriefRow } from '../board/brief-row';
import { gist } from '../board/gist';
import { TaskGroup, teamLine, type TaskRow } from '../factory/task-rows';
import { useDecisions } from '../inbox/open-rows';
import { useOpenSessionNotice } from '../sessions/open-session';
import { useRemoveDraftGoalAction } from '../sessions/plan/remove-draft-goal';
import { formatTokens } from '../settings/accounts/usage-text';
import { WorkOnThis } from '../workbench/work-on-this';
import { DiscussButton } from './discuss-button';
import classes from './goal-page.module.css';
import { GoalEditForm } from './goal-edit-form';
import { NextAction, nextStep } from './goal-next-step';
import { SinceRow, type OpenedDigest } from './goal-since';
import { GoalStanding } from './goal-standing';
import { GoalTasks } from './goal-tasks';
import { QaChecklist } from './qa-checklist';

export interface GoalPageProps {
  readonly project: ProjectViewDto;
  readonly summary: GoalSummaryDto;
  readonly rows: readonly TaskRow[];
  /** The task rows' runs or batches are still loading. */
  readonly loading: boolean;
  /** Why the task rows could not be read, when they could not. */
  readonly error: string | null;
  readonly opened: OpenedDigest;
  readonly onStart: () => void;
}

const CHECK_LABEL: Readonly<Record<CriterionCheck, string>> = {
  [CriterionCheck.Task]: 'Its task is done',
  [CriterionCheck.Merged]: 'Its pull request merges',
  [CriterionCheck.Command]: 'A command passes',
  [CriterionCheck.Accept]: 'You accept it',
};

/**
 * A goal on its own page. The left column says where it stands, with what holds it up, then its tasks; the
 * right says what it is for, when it is done, and a line for each thing there is to look into.
 */
export function GoalPage({
  project,
  summary,
  rows: allRows,
  loading,
  error,
  opened,
  onStart,
}: GoalPageProps) {
  const { goal, digest } = summary;
  const asked = useDecisions(project.id).runs;
  // A stopped run with an open question stands as the question, in the panel, the bar and the list alike.
  const rows = allRows.map((row) =>
    row.failed !== null && asked.has(row.failed.id)
      ? { ...row, failed: null, group: TaskGroup.NeedsYou }
      : row,
  );
  const ready = rows.filter((r) => r.bucket === 'ready').length;
  const step = nextStep(digest, ready);
  const removal = useRemoveDraftGoalAction(summary);
  const [editing, setEditing] = useState(false);
  const startEditing = () => {
    setEditing(true);
  };
  return (
    <Container size={ContentWidth.Page} w="100%">
      <TitleRow
        title={goal.title}
        meta={<ScopeBadge name={project.name} projectId={project.id} />}
      />
      <Group wrap="nowrap" align="center" gap="xs" pb="md">
        <Anchor
          renderRoot={(props) => <Link {...props} to="/goals" />}
          size="xs"
          c="dimmed"
          mr="auto"
        >
          <Group gap={4} wrap="nowrap">
            <IconArrowLeft size={12} aria-hidden />
            All Goals
          </Group>
        </Anchor>
        <WorkOnThis project={project} goalId={goal.id} />
        <DiscussButton goalId={goal.id} />
        <Menu position="bottom-end">
          <Menu.Target>
            <ActionIcon variant="subtle" color="gray" size={30} aria-label="More goal actions">
              <IconDots size={16} stroke={1.5} aria-hidden />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              renderRoot={(props) => <Link {...props} to="/board" search={{ goal: goal.id }} />}
            >
              Show on Board
            </Menu.Item>
            <Menu.Item leftSection={<IconPencil size={14} aria-hidden />} onClick={startEditing}>
              Edit Goal
            </Menu.Item>
            {removal.offer === 'available' ? (
              <>
                <Menu.Divider />
                <Menu.Item
                  color="red"
                  leftSection={<IconTrash size={14} aria-hidden />}
                  onClick={removal.open}
                >
                  Remove Draft Goal
                </Menu.Item>
              </>
            ) : null}
          </Menu.Dropdown>
        </Menu>
      </Group>
      {removal.modal}
      <Grid gap="xl" pb="xl">
        <Grid.Col span={{ base: 12, md: 7.5 }}>
          <Stack gap="xl">
            <GoalStanding digest={digest} rows={rows}>
              <NextStepAction
                action={step.action}
                ready={ready}
                more={rows.some((r) => r.bucket === 'not_started')}
                goalId={goal.id}
                onStart={onStart}
              />
            </GoalStanding>
            <GoalTasks rows={rows} loading={loading} error={error} />
          </Stack>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 4.5 }}>
          <RaisedPanel>
            {editing ? (
              <Section title="Edit Goal">
                <GoalEditForm
                  // A form seeded from one goal never saves onto another.
                  key={goal.id}
                  goal={goal}
                  onDone={() => {
                    setEditing(false);
                  }}
                />
              </Section>
            ) : (
              <>
                <About objective={goal.objective} onEdit={startEditing} />
                <DoneWhen summary={summary} />
              </>
            )}
            <QaChecklistSection projectId={project.id} goalId={goal.id} />
            <More summary={summary} opened={opened} />
          </RaisedPanel>
        </Grid.Col>
      </Grid>
    </Container>
  );
}

/** The next step's one button; a stopped run's Retry is in Stopped, beside its reason. */
function NextStepAction({
  action,
  ready,
  more,
  goalId,
  onStart,
}: {
  readonly action: NextAction | null;
  readonly ready: number;
  /** Whether tasks that are not ready yet are left to follow. */
  readonly more: boolean;
  readonly goalId: GoalSummaryDto['goal']['id'];
  readonly onStart: () => void;
}) {
  const navigate = useNavigate();
  switch (action) {
    case null:
    case NextAction.Answer:
      return null;
    case NextAction.Retry:
    case NextAction.Start:
      if (ready === 0) return null;
      return (
        <Group gap="sm">
          <Button
            size="xs"
            variant={action === NextAction.Start ? 'filled' : 'default'}
            onClick={onStart}
          >
            {`Start ${String(ready)} Ready Task${ready === 1 ? '' : 's'}`}
          </Button>
          {more ? (
            <Text size="xs" c="dimmed">
              The rest start as what they wait on merges.
            </Text>
          ) : null}
        </Group>
      );
    case NextAction.Merge:
      return (
        <Button
          size="xs"
          variant="default"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            void navigate({ to: '/board', search: { goal: goalId } });
          }}
        >
          Open Board
        </Button>
      );
  }
}

/** A part of the right column's panel: its name over its content. */
function Section({
  title,
  aside,
  children,
}: {
  readonly title: string;
  /** Beside the name, at the column's edge: a count in words, or an icon button. */
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Stack component="section" gap="xs" aria-label={title} className={classes['part']}>
      <Group justify="space-between" wrap="nowrap" align="center" mih={22}>
        <Text size="sm" fw={600} c="bright">
          {title}
        </Text>
        {aside}
      </Group>
      {children}
    </Stack>
  );
}

/** Three lines of the objective, before Show More. */
const OBJECTIVE_HEIGHT = 63;

function About({ objective, onEdit }: { readonly objective: string; readonly onEdit: () => void }) {
  return (
    <Section
      title="About This Goal"
      aside={
        <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Edit Goal" onClick={onEdit}>
          <IconPencil size={14} aria-hidden />
        </ActionIcon>
      }
    >
      <Spoiler
        maxHeight={OBJECTIVE_HEIGHT}
        showLabel="Show More"
        hideLabel="Show Less"
        styles={{ control: { fontSize: 'var(--mantine-font-size-xs)' } }}
      >
        <Text size="sm">{objective}</Text>
      </Spoiler>
    </Section>
  );
}

/** How many criteria show before Show All, what is still to prove first. */
const CRITERIA_SHOWN = 4;
/** Longer than two lines of the column hold. */
const LONG_CRITERION = 85;

/**
 * The goal's criteria, each with whether it is proven; its mark's tooltip says how it is. The first few show, cut to
 * two lines, until Show All.
 */
function DoneWhen({ summary }: { readonly summary: GoalSummaryDto }) {
  const { criteria } = summary.goal;
  const [whole, setWhole] = useState(false);
  const isDone = (c: (typeof criteria)[number]): boolean => c.state === CriterionState.Proven;
  const ordered = [...criteria.filter((c) => !isDone(c)), ...criteria.filter(isDone)];
  const proven = criteria.length - criteria.filter((c) => !isDone(c)).length;
  const more =
    criteria.length > CRITERIA_SHOWN || criteria.some((c) => c.text.length > LONG_CRITERION);
  return (
    <Section
      title="Done When"
      aside={
        criteria.length === 0 ? null : (
          <Text size="xs" c="dimmed">
            {`${String(proven)} of ${String(criteria.length)} proven`}
          </Text>
        )
      }
    >
      {criteria.length === 0 ? (
        <Text size="sm" c="dimmed">
          No criteria: the goal is done when every task has merged.
        </Text>
      ) : (
        <Stack gap={10}>
          {(whole ? ordered : ordered.slice(0, CRITERIA_SHOWN)).map((c) => {
            const isProven = isDone(c);
            const Mark = isProven ? IconCircleCheck : IconCircleDashed;
            return (
              <Group key={c.id} gap={10} wrap="nowrap" align="flex-start">
                <Tooltip label={CHECK_LABEL[c.check]}>
                  <Mark
                    size={16}
                    stroke={1.5}
                    aria-label={isProven ? 'Proven' : 'Not proven yet'}
                    color={
                      isProven ? 'var(--mantine-color-green-text)' : 'var(--mantine-color-dimmed)'
                    }
                    style={{ flex: 'none', marginTop: 2 }}
                  />
                </Tooltip>
                <Text
                  size="sm"
                  {...(isProven ? { c: 'dimmed' } : {})}
                  {...(whole ? {} : { lineClamp: 2 })}
                >
                  {c.text}
                </Text>
              </Group>
            );
          })}
          {more ? (
            <Anchor
              component="button"
              size="xs"
              aria-expanded={whole}
              style={{ alignSelf: 'flex-start' }}
              onClick={() => {
                setWhole(!whole);
              }}
            >
              {whole
                ? 'Show Less'
                : criteria.length > 1
                  ? `Show All ${String(criteria.length)}`
                  : 'Show All'}
            </Anchor>
          ) : null}
        </Stack>
      )}
    </Section>
  );
}

/** The steps only the builder can try for this goal; nothing while there are none. */
function QaChecklistSection({
  projectId,
  goalId,
}: {
  readonly projectId: ProjectId;
  readonly goalId: GoalId;
}) {
  const checklist = useQaChecklist(projectId, goalId);
  if ((checklist.data ?? []).length === 0) return null;
  return (
    <Section title="QA Checklist">
      <QaChecklist projectId={projectId} goalId={goalId} />
    </Section>
  );
}

function costLine(cost: GoalSummaryDto['digest']['cost']): string {
  return [
    `${formatTokens(cost.tokens)} tokens`,
    `${String(cost.sessions)} ${cost.sessions === 1 ? 'session' : 'sessions'}`,
    cost.dollars === null ? null : `$${cost.dollars.toFixed(2)}`,
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

/** One line for each thing there is to look into, as a task's Brief has them; each opens in place. */
function More({
  summary,
  opened,
}: {
  readonly summary: GoalSummaryDto;
  readonly opened: OpenedDigest;
}) {
  const { goal, digest } = summary;
  const planned = useShapeOf({ goalId: goal.id });
  const { open, notice } = useOpenSessionNotice();
  const notes = goal.description.trim();
  const team = teamLine(digest.team);
  const chatId = planned.data?.chatId ?? null;
  return (
    <Section title="More">
      <div>
        {goal.caresMost === null ? null : (
          <BriefRow label="Matters most" value={goal.caresMost} opening>
            <Text size="sm">{goal.caresMost}</Text>
          </BriefRow>
        )}
        {notes === '' ? null : (
          <BriefRow label="Notes" value={gist(notes)} opening>
            <Box fz="sm">
              <Markdown text={notes} />
            </Box>
          </BriefRow>
        )}
        <SinceRow opened={opened} />
        {planned.isPending ? null : (
          <BriefRow
            label="Planned in"
            value={
              planned.isError ? (
                `Couldn't read it: ${planned.error.message}`
              ) : chatId === null ? (
                'A brief, with no session'
              ) : (
                <Anchor
                  component="button"
                  size="sm"
                  onClick={() => {
                    open(chatId);
                  }}
                >
                  {planned.data.title ?? 'Its session'}
                </Anchor>
              )
            }
          />
        )}
        {team === '' ? null : (
          <BriefRow label="Team" value={team} opening>
            <Text size="sm">{team}</Text>
          </BriefRow>
        )}
        {digest.cost.sessions === 0 ? null : (
          <BriefRow label="Cost" value={costLine(digest.cost)} />
        )}
      </div>
      {notice}
    </Section>
  );
}
