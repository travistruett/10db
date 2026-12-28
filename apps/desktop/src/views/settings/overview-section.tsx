import type { AccountDto } from '@10db/contracts';
import { Button, Divider, Group, Paper, Skeleton, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconCircleCheck } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import type { UseQueryResult } from '@tanstack/react-query';
import { Fragment } from 'react';
import { useAccounts } from '../../daemon/account-queries';
import { useBenchmarkStatus } from '../../daemon/benchmark-queries';
import { useGithubStatus } from '../../daemon/github-queries';
import { useJudgeStatus } from '../../daemon/judge-queries';
import { useCatalogueStatus } from '../../daemon/model-queries';
import { useSlackStatus } from '../../daemon/people';
import { useProjects, useSystemCheck } from '../../daemon/queries';
import { useSelfUpdate } from '../../daemon/self-update-queries';
import { SKELETON_ON_PANEL } from '../../shell/page-loading';
import { useNow } from '../../shell/relative';
import { accountUsedBy } from './accounts/used-by';
import { ArchivedProjectsCard } from './archived-projects-card';
import { OverviewRowView } from './overview-row';
import {
  accountState,
  agentState,
  benchmarkState,
  catalogueState,
  githubState,
  OverviewGroup,
  selfUpdateState,
  slackState,
  sortRows,
  summarise,
  type OverviewRow,
  type RowMark,
  type RowState,
  type Summary,
} from './overview-rows';
import { MARK_OF_KIND } from './row-mark';
import { SettingsSectionKey } from './sections';
import { SectionHeading } from './section-heading';

interface Shell {
  readonly id: string;
  readonly name: string;
  readonly group: OverviewGroup;
  readonly mark: RowMark;
  readonly link: OverviewRow['link'];
}

/** A row whose query has no answer: still loading, or a failed read the builder can retry. */
function unread(query: UseQueryResult, shell: Shell): OverviewRow {
  if (query.isError)
    return {
      ...shell,
      state: { kind: 'failed' },
      retry: () => {
        void query.refetch();
      },
    };
  return { ...shell, state: { kind: 'loading' }, retry: null };
}

/** A row from one query: what `read` makes of its answer, else `unread`. */
function fromQuery<T>(
  query: UseQueryResult<T>,
  shell: Shell,
  read: (data: T) => RowState,
): OverviewRow {
  if (query.data === undefined) return unread(query, shell);
  return { ...shell, state: read(query.data), retry: null };
}

function accountRows(
  query: UseQueryResult<AccountDto[]>,
  usedBy: (account: AccountDto) => readonly string[],
): OverviewRow[] {
  const link = { section: SettingsSectionKey.Accounts, focus: null };
  const shell = { group: OverviewGroup.Access, mark: 'key' as const, link };
  if (query.data === undefined)
    return [unread(query, { ...shell, id: 'accounts', name: 'Accounts' })];
  return query.data
    .filter((account) => !account.archived)
    .map((account) => ({
      ...shell,
      id: account.id,
      name: account.label,
      mark: MARK_OF_KIND[account.kind],
      link: { section: SettingsSectionKey.Accounts, focus: account.id },
      state: accountState(account, usedBy(account)),
      retry: null,
    }));
}

/** The agent CLIs the daemon pins, one row each once `/system` answers. */
const AGENT_NAMES = ['Claude Code', 'Codex'] as const;

/** Every connection's row, built from the queries the cards and sections already use. */
function useOverviewRows(): OverviewRow[] {
  const now = useNow();
  const accounts = useAccounts();
  const projects = useProjects();
  const judge = useJudgeStatus();
  const github = useGithubStatus();
  const slack = useSlackStatus();
  const benchmarks = useBenchmarkStatus();
  const catalogue = useCatalogueStatus();
  const system = useSystemCheck();
  const selfUpdate = useSelfUpdate();
  const integrations = (focus: string) => ({ section: SettingsSectionKey.Integrations, focus });
  const updates = { section: SettingsSectionKey.Updates, focus: null };
  const agentRows: OverviewRow[] =
    system.data === undefined
      ? // One row per agent the daemon pins, so the group holds its loaded height while it reads.
        AGENT_NAMES.map((name, i) =>
          unread(system, {
            id: `agent-copies-${String(i)}`,
            name,
            group: OverviewGroup.Data,
            mark: 'terminal',
            link: updates,
          }),
        )
      : (system.data.agents ?? []).map((agent) => ({
          id: `agent-${agent.tool}`,
          name: agent.label,
          group: OverviewGroup.Data,
          mark: 'terminal',
          link: updates,
          state: agentState(agent),
          retry: null,
        }));
  return sortRows([
    ...accountRows(accounts, (account) => accountUsedBy(account, projects.data ?? [], judge.data)),
    fromQuery(
      github,
      {
        id: 'github',
        name: 'GitHub',
        group: OverviewGroup.Services,
        mark: 'github',
        link: integrations('github'),
      },
      githubState,
    ),
    fromQuery(
      slack,
      {
        id: 'slack',
        name: 'Slack',
        group: OverviewGroup.Services,
        mark: 'slack',
        link: integrations('slack'),
      },
      slackState,
    ),
    fromQuery(
      benchmarks,
      {
        id: 'artificial-analysis',
        name: 'Artificial Analysis',
        group: OverviewGroup.Services,
        mark: 'gauge',
        link: integrations('artificial-analysis'),
      },
      (status) => benchmarkState(status, now),
    ),
    fromQuery(
      catalogue,
      {
        id: 'models-dev',
        name: 'models.dev',
        group: OverviewGroup.Data,
        mark: 'database',
        link: { section: SettingsSectionKey.Models, focus: null },
      },
      (status) => catalogueState(status, now),
    ),
    ...agentRows,
    fromQuery(
      selfUpdate,
      {
        id: 'self-update',
        name: 'Self-update',
        group: OverviewGroup.Data,
        mark: 'refresh',
        link: updates,
      },
      selfUpdateState,
    ),
  ]);
}

const GROUP_TITLE: Readonly<Record<OverviewGroup, string>> = {
  [OverviewGroup.Access]: 'Model Access',
  [OverviewGroup.Services]: 'Services',
  [OverviewGroup.Data]: 'Data and Downloads',
};

const GROUPS: readonly OverviewGroup[] = [
  OverviewGroup.Access,
  OverviewGroup.Services,
  OverviewGroup.Data,
];

/** The summary's one height in every state, so its answer never moves the rows under it. */
const SUMMARY_HEIGHT = 48;
const CENTRED = { alignItems: 'center' } as const;

/** "Is anything broken?": a placeholder until every row has answered, then what needs the builder, or that nothing does. */
function SummaryLine({ summary }: { readonly summary: Summary }) {
  switch (summary.kind) {
    case 'loading':
      return (
        <Paper
          withBorder
          radius="md"
          px="md"
          h={SUMMARY_HEIGHT}
          display="flex"
          style={CENTRED}
          className={SKELETON_ON_PANEL}
          role="status"
          aria-label="Loading what needs you"
        >
          <Group gap="sm" wrap="nowrap" w="100%">
            <Skeleton height={18} circle />
            <Skeleton height={12} width={180} />
          </Group>
        </Paper>
      );
    case 'ok':
      return (
        <Paper withBorder radius="md" px="md" h={SUMMARY_HEIGHT} display="flex" style={CENTRED}>
          <Group gap="sm" wrap="nowrap">
            <IconCircleCheck size={18} color="var(--mantine-color-teal-filled)" aria-hidden />
            <Text size="sm">Nothing needs you</Text>
          </Group>
        </Paper>
      );
    case 'needs':
      return (
        <Paper
          radius="md"
          px="md"
          py={8}
          mih={SUMMARY_HEIGHT}
          bg="var(--mantine-color-yellow-light)"
          display="flex"
          style={CENTRED}
        >
          <Group gap="sm" wrap="nowrap" align="center">
            <IconAlertTriangle
              size={18}
              color="var(--mantine-color-yellow-light-color)"
              aria-hidden
              style={{ flex: 'none' }}
            />
            <Group gap="xs" flex={1} miw={0}>
              <Text
                size="sm"
                fw={500}
                c="var(--mantine-color-yellow-light-color)"
                style={{ flex: 'none' }}
              >
                {summary.rows.length === 1
                  ? '1 connection needs you'
                  : `${String(summary.rows.length)} connections need you`}
              </Text>
              <Group gap="xs">
                {summary.rows.map((row) => (
                  <Button
                    key={row.id}
                    size="compact-sm"
                    variant="default"
                    renderRoot={(props) => (
                      <Link
                        {...props}
                        to="/settings/$section"
                        params={{ section: row.link.section }}
                        search={row.link.focus === null ? {} : { focus: row.link.focus }}
                      />
                    )}
                  >
                    {row.name}
                  </Button>
                ))}
              </Group>
            </Group>
          </Group>
        </Paper>
      );
  }
}

/** Settings › Overview: every connection's state at once, each row a link to what fixes it. */
export function OverviewSection() {
  const rows = useOverviewRows();
  const summary = summarise(rows);
  return (
    <Stack gap="xl">
      <SummaryLine summary={summary} />
      {GROUPS.map((group) => {
        const inGroup = rows.filter((row) => row.group === group);
        if (inGroup.length === 0) return null;
        return (
          <Stack key={group} gap="xs">
            <SectionHeading title={GROUP_TITLE[group]} />
            <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
              {inGroup.map((row, i) => (
                <Fragment key={row.id}>
                  {i > 0 ? <Divider /> : null}
                  <OverviewRowView row={row} />
                </Fragment>
              ))}
            </Paper>
          </Stack>
        );
      })}
      <ArchivedProjectsCard />
    </Stack>
  );
}
