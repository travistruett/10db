import {
  ReportWindowKind,
  type InboxItemId,
  type NightReportAccountUse,
  type ReportDto,
  type TaskId,
} from '@10db/contracts';
import { Box, Container, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { IconEye, IconFold } from '@tabler/icons-react';
import { ContentWidth } from '../../shell/content-width';
import { SectionLabel } from '../../shell/section-label';
import { StatTile } from '../../shell/stat-tile';
import {
  CardLine,
  FirstLines,
  Fold,
  Line,
  LineAction,
  Panel,
  ReadingLine,
  plural,
} from './report-parts';

/** What an account paid for, as the plan's kind says it: a share of its limit, or tokens and dollars. */
function planUse(account: NightReportAccountUse): string {
  const sessions = `${String(account.sessions)} ${plural(account.sessions, 'session', 'sessions')}`;
  if (account.planSharePercent !== null)
    return `${sessions} · ${String(account.planSharePercent)}% of the plan's limit`;
  if (account.noPlanLimit)
    return `${sessions} · ${account.tokens.toLocaleString()} tokens, $${(account.costUsd ?? 0).toFixed(2)} (no plan limit)`;
  return `${sessions} · ${account.tokens.toLocaleString()} Codex tokens`;
}

/** The page's heading and byline for its window. */
function heading(report: ReportDto): { readonly title: string; readonly byline: string } {
  if (report.window === ReportWindowKind.Day)
    return { title: 'The last 24 hours', byline: 'What changed across your projects.' };
  if (report.window === ReportWindowKind.Week)
    return { title: 'The last 7 days', byline: 'What changed across your projects.' };
  return {
    title: 'Since you last looked',
    byline: `${
      report.lastReadAt === null
        ? 'The last 24 hours'
        : `Since ${new Date(report.lastReadAt).toLocaleString()}`
    }. Leaving the Report marks it read.`,
  };
}

/** A small yellow dot with a ring, the mark of what waits on the builder. */
function WaitsDot() {
  return (
    <Box
      component="span"
      aria-hidden
      w={8}
      h={8}
      style={{
        display: 'inline-block',
        flex: 'none',
        borderRadius: '50%',
        background: 'var(--mantine-color-yellow-filled)',
      }}
    />
  );
}

/**
 * The Report's body in the order the builder acts: the three counts, then what needs them (decisions and setup
 * health), then what is worth knowing (the watchpoints' risky and unrecognised changes, assumptions, skipped work,
 * changed settings files), then what is routine (changes that only add, folded, and plan use).
 */
export function ReportBody({
  report,
  onOpenCard,
  onOpenTask,
}: {
  readonly report: ReportDto;
  readonly onOpenCard: (id: InboxItemId) => void;
  readonly onOpenTask: (id: TaskId) => void;
}) {
  const { counts } = report;
  const { title, byline } = heading(report);
  const listed = report.watchpoints.filter((g) => g.listed.length > 0);
  const additive = report.watchpoints.flatMap((g) =>
    g.additive.map((reading) => ({ reading, watchpoint: g.label })),
  );
  const needsYou = report.decisions.length + report.setupHealth.length > 0;
  const worthKnowing =
    listed.length +
      report.assumptions.length +
      report.skipped.length +
      report.settingsChanged.length >
    0;
  const routine = additive.length + report.accounts.length > 0;
  return (
    <Container size={ContentWidth.Page} px={0} pb="xl">
      <Stack gap="lg">
        <Box>
          <Title order={2} fz={20} fw={600}>
            {title}
          </Title>
          <Text c="dimmed" fz="sm" mt={2}>
            {byline}
          </Text>
        </Box>
        <SimpleGrid cols={3} spacing={12} component="section" aria-label="Counts">
          <StatTile
            n={counts.decisions}
            mark={<WaitsDot />}
            label={plural(counts.decisions, 'decision waits on you', 'decisions wait on you')}
          />
          <StatTile
            n={counts.worthKnowing}
            mark={<IconEye size={14} stroke={1.5} aria-hidden />}
            label="worth knowing"
          />
          <StatTile
            n={counts.routine}
            mark={<IconFold size={14} stroke={1.5} aria-hidden />}
            label="routine"
          />
        </SimpleGrid>

        <Stack gap="sm">
          <SectionLabel>Needs you</SectionLabel>
          {needsYou ? null : (
            <Text fz="sm" c="dimmed">
              Nothing waits on you.
            </Text>
          )}
          {report.decisions.length === 0 ? null : (
            <Panel title="Decisions" count={report.decisions.length}>
              {report.decisions.map((line, i) => (
                <CardLine
                  key={`${line.inboxItemId ?? ''}${String(i)}`}
                  line={line}
                  onOpenCard={onOpenCard}
                />
              ))}
            </Panel>
          )}
          {report.setupHealth.length === 0 ? null : (
            <Panel
              title="Setup health"
              count={report.setupHealth.length}
              note="Only your hands can fix these"
            >
              {report.setupHealth.map((line, i) => (
                <CardLine
                  key={`${line.inboxItemId ?? ''}${String(i)}`}
                  line={line}
                  onOpenCard={onOpenCard}
                />
              ))}
            </Panel>
          )}
        </Stack>

        {worthKnowing ? (
          <Stack gap="sm">
            <SectionLabel>Worth knowing</SectionLabel>
            {listed.map((group) => (
              <Panel key={group.key} title={group.label} count={group.listed.length}>
                <FirstLines
                  one="change"
                  many="changes"
                  lines={group.listed.map((reading) => (
                    <ReadingLine
                      key={reading.workstreamId}
                      reading={reading}
                      onOpenTask={onOpenTask}
                    />
                  ))}
                />
              </Panel>
            ))}
            {report.assumptions.length === 0 ? null : (
              <Panel
                title="Assumptions"
                count={report.assumptions.length}
                note="Where a lane went ahead instead of waiting"
              >
                <FirstLines
                  one="assumption"
                  many="assumptions"
                  lines={report.assumptions.map((a, i) => {
                    const { taskId } = a;
                    return (
                      <Line
                        key={`${a.question}${String(i)}`}
                        title={a.question}
                        // The fact is worded to sit inside the report file's brackets; here it opens a line.
                        fact={`${a.fact.charAt(0).toUpperCase()}${a.fact.slice(1)}`}
                        project={a.project}
                        action={
                          taskId === undefined ? null : (
                            <LineAction
                              label="View Task"
                              onClick={() => {
                                onOpenTask(taskId);
                              }}
                            />
                          )
                        }
                      />
                    );
                  })}
                />
              </Panel>
            )}
            {report.skipped.length === 0 ? null : (
              <Panel
                title="Skipped"
                count={report.skipped.length}
                note="Left for you while you were away"
              >
                <FirstLines
                  one="skipped run"
                  many="skipped runs"
                  lines={report.skipped.map((line, i) => (
                    <Line
                      key={`${line.title}${String(i)}`}
                      title={line.title}
                      project={line.project}
                    />
                  ))}
                />
              </Panel>
            )}
            {report.settingsChanged.length === 0 ? null : (
              <Panel title="Settings changed" count={report.settingsChanged.length}>
                <FirstLines
                  one="task"
                  many="tasks"
                  lines={report.settingsChanged.map((line, i) => (
                    <Line
                      key={`${line.title}${String(i)}`}
                      title={line.title}
                      project={line.project}
                    />
                  ))}
                />
              </Panel>
            )}
          </Stack>
        ) : null}

        {routine ? (
          <Stack gap="sm">
            <SectionLabel>Routine</SectionLabel>
            {additive.length === 0 ? null : (
              <Panel
                title="Changes that only add"
                count={additive.length}
                note="Nothing existing was changed or removed"
              >
                <Fold
                  label={`Show ${String(additive.length)} routine ${plural(additive.length, 'change', 'changes')}`}
                  openLabel={`Hide ${String(additive.length)} routine ${plural(additive.length, 'change', 'changes')}`}
                >
                  {additive.map(({ reading, watchpoint }) => (
                    <ReadingLine
                      key={`${watchpoint}${reading.workstreamId}`}
                      reading={reading}
                      watchpoint={watchpoint}
                      onOpenTask={onOpenTask}
                    />
                  ))}
                </Fold>
              </Panel>
            )}
            {report.accounts.length === 0 ? null : (
              <Panel title="Plan use" count={report.accounts.length}>
                {report.accounts.map((account) => (
                  <Line key={account.accountId} title={account.label} fact={planUse(account)} />
                ))}
              </Panel>
            )}
          </Stack>
        ) : null}
      </Stack>
    </Container>
  );
}
