import {
  ReportWindowKind,
  WatchpointChange,
  type InboxItemId,
  type NightReportAccountUse,
  type NightReportCardLine,
  type ReportDto,
  type ReportReading,
  type ReportWatchpointGroup,
  type TaskId,
} from '@10db/contracts';
import {
  Alert,
  Badge,
  Box,
  Button,
  Collapse,
  Group,
  Paper,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useMarkReportRead, useReport } from '../../daemon/report-queries';
import { TitleRow } from '../../shell/title-row';

const WINDOW_LABELS: Readonly<Record<ReportWindowKind, string>> = {
  [ReportWindowKind.SinceRead]: 'Since You Last Looked',
  [ReportWindowKind.Day]: '24 Hours',
  [ReportWindowKind.Week]: '7 Days',
};

const WINDOWS: readonly ReportWindowKind[] = Object.values(ReportWindowKind);

const windowOf = (value: string): ReportWindowKind =>
  WINDOWS.find((w) => w === value) ?? ReportWindowKind.SinceRead;

const NON_TEXT_INPUTS: ReadonlySet<string> = new Set(['radio', 'checkbox', 'button']);

/** Whether the key was typed in a text field, where Esc belongs to the field, not the Report. */
function typesText(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && !NON_TEXT_INPUTS.has(target.type);
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

function Tile({
  value,
  label,
  color,
}: {
  readonly value: number;
  readonly label: string;
  readonly color?: string | undefined;
}) {
  return (
    <Paper withBorder p="sm" radius="md">
      <Text
        fz={22}
        fw={600}
        c={color ?? 'inherit'}
        lh={1.1}
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        {value}
      </Text>
      <Text fz={12} c="dimmed">
        {label}
      </Text>
    </Paper>
  );
}

function Section({
  title,
  note,
  count,
  children,
}: {
  readonly title: string;
  readonly note?: string | undefined;
  readonly count: number;
  readonly children: ReactNode;
}) {
  return (
    <Paper withBorder radius="md" component="section" aria-label={title}>
      <Group gap="sm" px="md" py="sm" wrap="nowrap">
        <Text fw={600}>{title}</Text>
        <Badge size="sm" variant="light" color="gray">
          {count}
        </Badge>
        {note === undefined ? null : (
          <Text fz={12} c="dimmed" truncate>
            {note}
          </Text>
        )}
      </Group>
      <Stack gap={0}>{children}</Stack>
    </Paper>
  );
}

/** One line of a section: a title, a dim second line, and at most one action. */
function Line({
  title,
  detail,
  action,
}: {
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <Group
      gap="md"
      px="md"
      py="sm"
      wrap="nowrap"
      justify="space-between"
      align="center"
      style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}
    >
      <Box style={{ minWidth: 0 }}>
        <Text fz="sm" fw={500} style={{ overflowWrap: 'anywhere' }}>
          {title}
        </Text>
        {detail === undefined ? null : (
          <Text fz={12} c="dimmed" style={{ overflowWrap: 'anywhere' }}>
            {detail}
          </Text>
        )}
      </Box>
      {action}
    </Group>
  );
}

function CardLine({
  line,
  action,
  onOpenCard,
}: {
  readonly line: NightReportCardLine;
  readonly action: string;
  readonly onOpenCard: (id: InboxItemId) => void;
}) {
  const { inboxItemId } = line;
  return (
    <Line
      title={line.title}
      detail={line.project}
      action={
        inboxItemId === undefined ? null : (
          <Button
            size="xs"
            variant="default"
            onClick={() => {
              onOpenCard(inboxItemId);
            }}
          >
            {action}
          </Button>
        )
      }
    />
  );
}

function ReadingLine({
  reading,
  onOpenTask,
}: {
  readonly reading: ReportReading;
  readonly onOpenTask: (id: TaskId) => void;
}) {
  const more = reading.fileCount - reading.files.length;
  const files = `${reading.files.join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`;
  return (
    <Line
      title={
        <>
          {reading.taskTitle}{' '}
          {reading.reviewerCleared !== undefined ? (
            <Badge size="xs" variant="light" color="teal">
              Reviewer: clean
            </Badge>
          ) : reading.change === WatchpointChange.Risky ? (
            <Badge size="xs" variant="light" color="orange">
              Risky
            </Badge>
          ) : (
            <Badge size="xs" variant="light" color="gray">
              Not classed
            </Badge>
          )}
        </>
      }
      detail={`${reading.project} · ${files}${reading.reviewerCleared === undefined ? '' : ` · Reviewer: clean. ${reading.reviewerCleared}`}`}
      action={
        <Button
          size="xs"
          variant="default"
          onClick={() => {
            onOpenTask(reading.taskId);
          }}
        >
          View Task
        </Button>
      }
    />
  );
}

/** A watchpoint's readings: risky and unclassed ones listed, additive ones folded to a count and a line each. */
function WatchpointGroup({
  group,
  onOpenTask,
}: {
  readonly group: ReportWatchpointGroup;
  readonly onOpenTask: (id: TaskId) => void;
}) {
  const [open, setOpen] = useState(false);
  const folded = group.additive.length;
  return (
    <Section
      title={group.label}
      count={group.listed.length + folded}
      note={folded === 0 ? undefined : `${String(folded)} routine, folded`}
    >
      {group.listed.map((reading) => (
        <ReadingLine key={reading.workstreamId} reading={reading} onOpenTask={onOpenTask} />
      ))}
      {folded === 0 ? null : (
        <>
          <UnstyledButton
            px="md"
            py="xs"
            aria-expanded={open}
            onClick={() => {
              setOpen((o) => !o);
            }}
            style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}
          >
            <Group gap={6}>
              {open ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
              <Text fz="sm" c="dimmed">
                {String(folded)} routine {plural(folded, 'change', 'changes')}: only adds beside
                what exists
              </Text>
            </Group>
          </UnstyledButton>
          <Collapse expanded={open}>
            {group.additive.map((reading) => (
              <Line
                key={reading.workstreamId}
                title={reading.taskTitle}
                detail={`${reading.project} · ${reading.files.join(', ')}`}
                action={
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => {
                      onOpenTask(reading.taskId);
                    }}
                  >
                    View Task
                  </Button>
                }
              />
            ))}
          </Collapse>
        </>
      )}
    </Section>
  );
}

/** What an account paid for, as the plan's kind says it: a share of its limit, or tokens and dollars. */
function planUse(account: NightReportAccountUse): string {
  const sessions = `${String(account.sessions)} ${plural(account.sessions, 'session', 'sessions')}`;
  if (account.planSharePercent !== null)
    return `${sessions} · ${String(account.planSharePercent)}% of the plan's limit`;
  if (account.noPlanLimit)
    return `${sessions} · ${account.tokens.toLocaleString()} tokens, $${(account.costUsd ?? 0).toFixed(2)} (no plan limit)`;
  return `${sessions} · ${account.tokens.toLocaleString()} Codex tokens`;
}

function ReportBody({
  report,
  onOpenCard,
  onOpenTask,
}: {
  readonly report: ReportDto;
  readonly onOpenCard: (id: InboxItemId) => void;
  readonly onOpenTask: (id: TaskId) => void;
}) {
  const { counts } = report;
  return (
    <Stack gap="md" maw={960} pb="xl">
      <Box>
        <Title order={2} fz={18}>
          What changed in your load-bearing parts
        </Title>
        <Text c="dimmed" fz="sm">
          {report.window === ReportWindowKind.SinceRead
            ? report.lastReadAt === null
              ? 'The last 7 days; you have not marked the Report read yet.'
              : `Since you marked it read, ${new Date(report.lastReadAt).toLocaleString()}.`
            : `The last ${report.window === ReportWindowKind.Day ? '24 hours' : '7 days'}.`}{' '}
          Nothing here waits on you except the decisions.
        </Text>
      </Box>
      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
        <Tile
          value={counts.decisions}
          label={plural(counts.decisions, 'decision waits on you', 'decisions wait on you')}
          color={counts.decisions > 0 ? 'yellow' : undefined}
        />
        <Tile value={counts.worthKnowing} label="worth knowing" />
        <Tile value={counts.routine} label="routine, folded" />
      </SimpleGrid>
      {report.decisions.length === 0 ? null : (
        <Section title="Decisions" count={report.decisions.length} note="Cards that wait on you.">
          {report.decisions.map((line, i) => (
            <CardLine
              key={`${line.inboxItemId ?? ''}${String(i)}`}
              line={line}
              action="Open Card"
              onOpenCard={onOpenCard}
            />
          ))}
        </Section>
      )}
      {report.setupHealth.length === 0 ? null : (
        <Section
          title="Setup health"
          count={report.setupHealth.length}
          note="Only your hands can fix these."
        >
          {report.setupHealth.map((line, i) => (
            <CardLine
              key={`${line.inboxItemId ?? ''}${String(i)}`}
              line={line}
              action="Open Card"
              onOpenCard={onOpenCard}
            />
          ))}
        </Section>
      )}
      {report.watchpoints.map((group) => (
        <WatchpointGroup key={group.key} group={group} onOpenTask={onOpenTask} />
      ))}
      {report.assumptions.length === 0 ? null : (
        <Section
          title="Assumptions"
          count={report.assumptions.length}
          note="Where a lane went ahead instead of waiting."
        >
          {report.assumptions.map((a, i) => (
            <Line
              key={`${a.question}${String(i)}`}
              title={a.question}
              detail={`${a.project} · assumed ${a.assumed ?? 'nothing'} · ${a.outcome}`}
              action={
                a.taskId === undefined ? null : (
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => {
                      if (a.taskId !== undefined) onOpenTask(a.taskId);
                    }}
                  >
                    View Task
                  </Button>
                )
              }
            />
          ))}
        </Section>
      )}
      {report.skipped.length === 0 ? null : (
        <Section
          title="Skipped"
          count={report.skipped.length}
          note="Left for you while you were away."
        >
          {report.skipped.map((line, i) => (
            <Line key={`${line.title}${String(i)}`} title={line.title} detail={line.project} />
          ))}
        </Section>
      )}
      {report.accounts.length === 0 ? null : (
        <Section title="Plan use" count={report.accounts.length} note="What each account paid for.">
          {report.accounts.map((account) => (
            <Line key={account.accountId} title={account.label} detail={planUse(account)} />
          ))}
        </Section>
      )}
    </Stack>
  );
}

/**
 * The Report, full width over the Inbox's list (Esc goes back): what changed since the builder last looked, or in
 * the last 24 hours or 7 days, with Mark Read to start the since-read window again. Nothing in it is a card; a
 * decision's Open Card and a reading's View Task take the builder to the thing itself.
 */
export function ReportView({
  active,
  onBack,
  onOpenCard,
  onOpenTask,
}: {
  /** False while a drawer is over it, so Esc closes the drawer first. */
  readonly active: boolean;
  readonly onBack: () => void;
  readonly onOpenCard: (id: InboxItemId) => void;
  readonly onOpenTask: (id: TaskId) => void;
}) {
  const [window, setWindow] = useState<ReportWindowKind>(ReportWindowKind.SinceRead);
  const report = useReport(window);
  const markRead = useMarkReportRead();
  // A listener of its own: the window switch's radio keeps focus after a click, and a hotkey hook skips keys from inputs.
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented && !typesText(event.target)) onBack();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [active, onBack]);
  return (
    <>
      <TitleRow
        title="Report"
        switcher={
          <SegmentedControl
            size="xs"
            aria-label="Report window"
            value={window}
            onChange={(value) => {
              setWindow(windowOf(value));
            }}
            data={WINDOWS.map((value) => ({ value, label: WINDOW_LABELS[value] }))}
          />
        }
        actions={
          <Group gap="xs" wrap="nowrap">
            <Button size="xs" variant="default" onClick={onBack}>
              Back to Inbox
            </Button>
            <Button
              size="xs"
              loading={markRead.isPending}
              onClick={() => {
                if (report.data !== undefined) markRead.mutate(report.data.until);
              }}
            >
              Mark Read
            </Button>
          </Group>
        }
      />
      <ScrollArea style={{ flex: 1, minHeight: 0 }} aria-label="Report" type="auto">
        <Box p="md">
          {report.error ? (
            <Alert color="red" title="Couldn't load the Report">
              {report.error.message}
            </Alert>
          ) : report.data === undefined ? null : (
            <ReportBody report={report.data} onOpenCard={onOpenCard} onOpenTask={onOpenTask} />
          )}
          {markRead.error ? (
            <Alert color="red" mt="md" title="Couldn't mark it read">
              {markRead.error.message}
            </Alert>
          ) : null}
        </Box>
      </ScrollArea>
    </>
  );
}
