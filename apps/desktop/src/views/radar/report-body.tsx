import {
  ResearchRunState,
  type ProjectViewDto,
  type ResearchFindingDto,
  type ResearchRunDto,
  type TaskId,
} from '@10db/contracts';
import { Box, Group, Paper, Stack, Text } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { Markdown } from '../../conversation';
import type { RecordRef } from '../../daemon/knowledge-queries';
import { FindingDrawer } from './finding-drawer';
import { FindingList, ItemFilters, type ItemFilter } from './finding-list';
import { reportItems, tagOf } from './report-items';
import { isFolded, sentence } from './run-words';

function Heading({ id, children }: { readonly id: string; readonly children: string }) {
  return (
    <Text fz={14} fw={600} c="var(--mantine-color-bright)" component="h2" m={0} id={id}>
      {children}
    </Text>
  );
}

/**
 * A filed report: the Summary (the brief, and what limited the run, if anything) on a raised panel, then
 * Findings: every item in one tagged list (findings by verdict, then what was set aside) with chips to narrow it,
 * each opening in the drawer, which walks the list as shown. A report with no findings says nothing needs the
 * builder.
 */
export function ReportBody({
  run,
  findings,
  projects,
  discussion = null,
  hashed,
  onOpenTask,
  onOpenRecord,
}: {
  readonly run: ResearchRunDto;
  readonly findings: readonly ResearchFindingDto[];
  readonly projects: readonly ProjectViewDto[];
  /** The discussion docked beside the report; opening one closes the finding's drawer, which would cover it. */
  readonly discussion?: object | null;
  /** The item a link's hash names; the drawer opens on it. */
  readonly hashed: string | null;
  readonly onOpenTask: (taskId: TaskId) => void;
  readonly onOpenRecord: (record: RecordRef, label: string) => void;
}): ReactNode {
  const items = reportItems(run, findings);
  const [filter, setFilter] = useState<ItemFilter>('all');
  const [openId, setOpenId] = useState<string | null>(hashed);
  // A link to another finding opens it.
  const [linked, setLinked] = useState(hashed);
  if (hashed !== linked) {
    setLinked(hashed);
    if (hashed !== null) setOpenId(hashed);
  }
  const [seenDiscussion, setSeenDiscussion] = useState(discussion);
  if (discussion !== seenDiscussion) {
    setSeenDiscussion(discussion);
    if (discussion !== null) setOpenId(null);
  }
  const shown = filter === 'all' ? items : items.filter((item) => tagOf(item) === filter);
  const decided = findings.filter((f) => isFolded(f.state)).length;
  return (
    <Stack gap="xl">
      {run.state === ResearchRunState.CutShort ? (
        <Text fz={12} c="dimmed">
          {`${sentence(run.error ?? 'Cut short')} This is what it found by then.`}
        </Text>
      ) : null}
      {run.brief === null && run.searchNote === null ? null : (
        <Stack gap="sm" component="section" aria-labelledby="radar-summary">
          <Heading id="radar-summary">Summary</Heading>
          <Paper variant="raised" radius="md" px="lg" py="md">
            {run.brief === null ? null : (
              <Box fz={15} lh={1.6} c="var(--mantine-color-bright)" maw={680}>
                <Markdown text={run.brief} />
              </Box>
            )}
            {run.searchNote === null ? null : (
              <Text
                fz={12}
                c="dimmed"
                mt={run.brief === null ? 0 : 'sm'}
                pt={run.brief === null ? 0 : 'sm'}
                style={
                  run.brief === null
                    ? undefined
                    : { borderTop: '1px solid var(--mantine-color-default-border)' }
                }
              >
                {run.searchNote}
              </Text>
            )}
          </Paper>
        </Stack>
      )}
      {items.length === 0 ? (
        <Stack gap="sm" component="section" aria-labelledby="radar-items">
          <Heading id="radar-items">Findings</Heading>
          <Paper variant="raised" radius="md" px="lg" py="md">
            <Text fz={13} c="dimmed">
              Nothing here needs you.
            </Text>
          </Paper>
        </Stack>
      ) : (
        <Stack gap="sm" component="section" aria-labelledby="radar-items">
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Group gap="sm" align="baseline" wrap="nowrap">
              <Heading id="radar-items">Findings</Heading>
              <Text fz={12} c="dimmed">
                {findings.length === 0
                  ? 'Nothing here needs you'
                  : `${String(decided)} of ${String(findings.length)} decided`}
              </Text>
            </Group>
            <ItemFilters
              items={items}
              value={filter}
              onChange={(next) => {
                // The drawer walks the list as shown, so a new filter closes it.
                setFilter(next);
                setOpenId(null);
              }}
            />
          </Group>
          <FindingList items={shown} openId={openId} onOpen={setOpenId} />
        </Stack>
      )}
      <FindingDrawer
        run={run}
        projects={projects}
        items={shown}
        openId={openId}
        onOpen={setOpenId}
        onOpenTask={onOpenTask}
        onOpenRecord={onOpenRecord}
      />
    </Stack>
  );
}
