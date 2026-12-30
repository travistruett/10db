import { InboxKind, type MetricsCardType, type MetricsTask, type TaskId } from '@10db/contracts';
import { Group, Text, UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { RaisedPanel } from '../../shell/raised-panel';
import { KIND_LABELS } from '../inbox/permission-labels';
import { roleLabel } from '../settings/role-labels';
import classes from './factory-overview.module.css';
import { shortAgo } from './short-ago';

export const counted = (n: number, one: string): string =>
  `${String(n)} ${one}${n === 1 ? '' : 's'}`;

/** What a check that is no step of its own is called. */
const CHECK_LABELS: Readonly<Record<string, string>> = {
  acceptance: 'Acceptance',
  plan_check: 'Plan Check',
};

/** "Sent back by Review twice, QA once" */
function sentBackLine(task: MetricsTask): string {
  const times = (n: number): string =>
    n === 1 ? 'once' : n === 2 ? 'twice' : `${String(n)} times`;
  return `Sent back by ${task.sentBack
    .map((s) => `${CHECK_LABELS[s.by] ?? roleLabel(s.by)} ${times(s.times)}`)
    .join(', ')}`;
}

/** What each row of tasks says under its title. */
export const TaskFact = {
  Finished: (task: MetricsTask, now: number): string => `Finished ${shortAgo(task.doneAt, now)}`,
  SentBack: sentBackLine,
  Sessions: (task: MetricsTask): string => counted(task.sessions, 'session'),
} as const;
export type TaskFact = (typeof TaskFact)[keyof typeof TaskFact];

/** Two lines: the name, whole, and what is worth knowing of it. */
function Words({ title, fact }: { readonly title: string; readonly fact: string }) {
  return (
    <div className={classes['decisionWords']}>
      <Text size="sm" lineClamp={2}>
        {title}
      </Text>
      <Text size="xs" c="dimmed" mt={2}>
        {fact}
      </Text>
    </div>
  );
}

/** Finished tasks, each opening its drawer. */
export function TaskRows({
  label,
  tasks,
  fact,
  now,
  onOpen,
}: {
  readonly label: string;
  readonly tasks: readonly MetricsTask[];
  readonly fact: TaskFact;
  readonly now: number;
  readonly onOpen: (id: TaskId) => void;
}) {
  return (
    <RaisedPanel>
      <div role="group" aria-label={label}>
        {tasks.map((task) => (
          <UnstyledButton
            key={task.taskId}
            className={classes['decision']}
            onClick={() => {
              onOpen(task.taskId);
            }}
          >
            <Words title={task.title} fact={fact(task, now)} />
            <IconChevronRight size={14} stroke={1.5} aria-hidden className={classes['goTo']} />
          </UnstyledButton>
        ))}
      </div>
    </RaisedPanel>
  );
}

const isKind = (type: string): type is InboxKind =>
  Object.values(InboxKind).some((kind) => kind === type);

/** A type of card is called by its kind where it has nothing narrower, else by its newest card's own words. */
const cardTypeName = (card: MetricsCardType): string =>
  isKind(card.type) ? `${KIND_LABELS[card.type]} cards` : card.example;

/** Types of Inbox card, each with how many were raised and how many the builder answered. */
export function CardTypeRows({
  label,
  cardTypes,
}: {
  readonly label: string;
  readonly cardTypes: readonly MetricsCardType[];
}) {
  return (
    <RaisedPanel>
      <div role="group" aria-label={label}>
        {cardTypes.map((card) => (
          <Group key={card.type} className={classes['fact'] ?? ''}>
            <Words
              title={cardTypeName(card)}
              fact={`${String(card.raised)} raised · ${
                card.answered === 0 ? 'you answered none' : `you answered ${String(card.answered)}`
              }`}
            />
          </Group>
        ))}
      </div>
    </RaisedPanel>
  );
}
