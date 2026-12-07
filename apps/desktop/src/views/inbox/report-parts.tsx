import {
  WatchpointChange,
  type InboxItemId,
  type NightReportCardLine,
  type ReportReading,
  type TaskId,
} from '@10db/contracts';
import { Badge, Box, Button, Collapse, Group, Paper, Text, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight, IconCircleCheck } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';

export const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

const HAIRLINE = '1px solid var(--mantine-color-default-border)';

/** One block of the Report: a raised panel with its name, a count and a short note, then its lines. */
export function Panel({
  title,
  count,
  note,
  children,
}: {
  readonly title: string;
  readonly count?: number | undefined;
  readonly note?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <Paper variant="raised" radius="md" component="section" aria-label={title}>
      <Group gap={8} px="md" pt={12} pb={10} wrap="nowrap" align="baseline">
        <Text fw={600} fz="sm" c="bright">
          {title}
        </Text>
        {count === undefined ? null : (
          <Text fz={12} c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {count}
          </Text>
        )}
        {note === undefined ? null : (
          <Text fz={12} c="dimmed" truncate ml="auto">
            {note}
          </Text>
        )}
      </Group>
      <div>{children}</div>
    </Paper>
  );
}

/**
 * One line of a panel, scannable at a glance: a title (with at most one mark), one fact under it, the project at the
 * right, and at most one action.
 */
export function Line({
  title,
  mark,
  fact,
  project,
  action,
}: {
  readonly title: ReactNode;
  readonly mark?: ReactNode;
  readonly fact?: ReactNode;
  readonly project?: string | undefined;
  readonly action?: ReactNode;
}) {
  return (
    <Group
      gap="md"
      px="md"
      py={10}
      wrap="nowrap"
      justify="space-between"
      align="center"
      style={{ borderTop: HAIRLINE }}
    >
      <Box style={{ minWidth: 0, flex: 1 }}>
        <Group gap={8} wrap="nowrap" align="center">
          <Text fz="sm" fw={500} lineClamp={1} style={{ overflowWrap: 'anywhere' }}>
            {title}
          </Text>
          {mark}
        </Group>
        {fact === undefined ? null : (
          <Box fz={12} c="dimmed" mt={2} style={{ overflowWrap: 'anywhere' }}>
            {fact}
          </Box>
        )}
      </Box>
      {project === undefined ? null : (
        <Text fz={12} c="dimmed" style={{ flex: 'none', whiteSpace: 'nowrap' }}>
          {project}
        </Text>
      )}
      {action}
    </Group>
  );
}

export function LineAction({
  label,
  onClick,
}: {
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <Button size="xs" variant="default" style={{ flex: 'none' }} onClick={onClick}>
      {label}
    </Button>
  );
}

/** A card the builder can answer, with Open Card when it is still open. */
export function CardLine({
  line,
  onOpenCard,
}: {
  readonly line: NightReportCardLine;
  readonly onOpenCard: (id: InboxItemId) => void;
}) {
  const { inboxItemId } = line;
  return (
    <Line
      title={line.title}
      project={line.project}
      action={
        inboxItemId === undefined ? null : (
          <LineAction
            label="Open Card"
            onClick={() => {
              onOpenCard(inboxItemId);
            }}
          />
        )
      }
    />
  );
}

/** The matched files, in the face for paths: the first few, then how many more. */
function Files({ reading }: { readonly reading: ReportReading }) {
  const more = reading.fileCount - reading.files.length;
  return (
    <Text span fz={12} c="dimmed" ff="monospace">
      {reading.files.join(', ')}
      {more > 0 ? (
        <Text span fz={12} c="dimmed" ff="text">
          {` and ${String(more)} more`}
        </Text>
      ) : null}
    </Text>
  );
}

/**
 * A finished task's reading of a watchpoint. Its fact is the files it changed, led by the reviewer's reason when a
 * reviewer cleared it; Risky is its only mark, since a change no rule recognised is listed without one.
 */
export function ReadingLine({
  reading,
  watchpoint,
  onOpenTask,
}: {
  readonly reading: ReportReading;
  /** The watchpoint's name, for a line listed outside its watchpoint's panel. */
  readonly watchpoint?: string;
  readonly onOpenTask: (id: TaskId) => void;
}) {
  const cleared = reading.reviewerCleared;
  return (
    <Line
      title={reading.taskTitle}
      mark={
        cleared === undefined && reading.change === WatchpointChange.Risky ? (
          <Badge size="sm" variant="light" color="orange" tt="none" style={{ flex: 'none' }}>
            Risky
          </Badge>
        ) : null
      }
      fact={
        cleared === undefined ? (
          <>
            {watchpoint === undefined ? null : `${watchpoint} · `}
            <Files reading={reading} />
          </>
        ) : (
          <>
            <Group gap={6} wrap="nowrap" align="flex-start">
              <IconCircleCheck
                size={14}
                stroke={1.5}
                aria-hidden
                style={{ flex: 'none', marginTop: 2, color: 'var(--mantine-color-green-filled)' }}
              />
              <Text span fz={12}>{`Reviewer cleared it: ${cleared}`}</Text>
            </Group>
            <Box pl={20} mt={2}>
              <Files reading={reading} />
            </Box>
          </>
        )
      }
      project={reading.project}
      action={
        <LineAction
          label="View Task"
          onClick={() => {
            onOpenTask(reading.taskId);
          }}
        />
      }
    />
  );
}

/** A fold under a panel's lines: closed, one line saying what it holds; open, its lines. */
export function Fold({
  label,
  openLabel,
  children,
}: {
  readonly label: string;
  /** What the line says while the fold is open. */
  readonly openLabel: string;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <UnstyledButton
        px="md"
        py={10}
        w="100%"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
        }}
        style={{ borderTop: HAIRLINE }}
      >
        <Group gap={6} wrap="nowrap">
          {open ? (
            <IconChevronDown size={14} stroke={1.5} aria-hidden />
          ) : (
            <IconChevronRight size={14} stroke={1.5} aria-hidden />
          )}
          <Text fz={12} c="dimmed">
            {open ? openLabel : label}
          </Text>
        </Group>
      </UnstyledButton>
      <Collapse expanded={open}>{children}</Collapse>
    </>
  );
}

/** How many lines a panel of the Report shows before the rest fold away. */
const SHOWN_LINES = 5;
/** A fold hides at least this many lines; fewer are shown, since a fold of one or two saves nothing. */
const FOLDED_AT_LEAST = 3;

/**
 * A panel's lines, the first few shown and the rest behind a fold that says how many, so a busy window opens as a
 * page to scan and not a wall.
 */
export function FirstLines({
  lines,
  one,
  many,
}: {
  readonly lines: readonly ReactNode[];
  /** What one folded line is, and what several are: "change", "changes". */
  readonly one: string;
  readonly many: string;
}) {
  const rest = lines.length - SHOWN_LINES;
  if (rest < FOLDED_AT_LEAST) return <>{lines}</>;
  const noun = plural(rest, one, many);
  return (
    <>
      {lines.slice(0, SHOWN_LINES)}
      <Fold label={`Show ${String(rest)} more ${noun}`} openLabel={`Hide ${String(rest)} ${noun}`}>
        {lines.slice(SHOWN_LINES)}
      </Fold>
    </>
  );
}
