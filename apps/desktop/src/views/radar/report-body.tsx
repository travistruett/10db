import {
  FindingVerdict,
  ResearchRunState,
  type ProjectViewDto,
  type ResearchFindingDto,
  type ResearchRunDto,
  type TaskId,
} from '@10db/contracts';
import { Box, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconWorldOff } from '@tabler/icons-react';
import { useEffect, type ReactNode } from 'react';
import { Markdown } from '../../conversation';
import type { RecordRef } from '../../daemon/knowledge-queries';
import { FindingCard } from './finding-card';
import { FindingRows } from './finding-rows';
import { SetAside } from './set-aside';
import { isFolded, sentence } from './run-words';

function Head({ id, children }: { readonly id: string; readonly children: string }) {
  return (
    <Text fz={14} fw={600} c="var(--mantine-color-bright)" component="h2" m={0} id={id}>
      {children}
    </Text>
  );
}

function scrollTo(id: string): void {
  document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

/** The tally line: each part scrolls to its section, and once something is decided it says how many. */
function Tally({
  run,
  findings,
}: {
  readonly run: ResearchRunDto;
  readonly findings: readonly ResearchFindingDto[];
}) {
  const decided = findings.filter((f) => isFolded(f.state)).length;
  const parts: { readonly words: string; readonly target: string }[] = [
    ...(run.tally.act > 0
      ? [{ words: `${String(run.tally.act)} to act on`, target: 'radar-act' }]
      : []),
    ...(run.tally.try > 0
      ? [{ words: `${String(run.tally.try)} to try`, target: 'radar-rows' }]
      : []),
    ...(run.tally.watch > 0
      ? [{ words: `${String(run.tally.watch)} to watch`, target: 'radar-rows' }]
      : []),
    ...(run.setAside.length > 0
      ? [{ words: `${String(run.setAside.length)} set aside`, target: 'radar-set-aside' }]
      : []),
  ];
  return (
    <Group gap={6} wrap="wrap" aria-label="Tally" role="group">
      {parts.map((part, index) => (
        <Group key={part.words} gap={6} wrap="nowrap">
          {index === 0 ? null : (
            <Text fz={13} c="dimmed" aria-hidden>
              ·
            </Text>
          )}
          <UnstyledButton
            fz={13}
            c="dimmed"
            onClick={() => {
              scrollTo(part.target);
            }}
          >
            {part.words}
          </UnstyledButton>
        </Group>
      ))}
      {decided > 0 ? (
        <Text fz={13} c="dimmed">
          {`· ${String(decided)} of ${String(findings.length)} decided`}
        </Text>
      ) : null}
    </Group>
  );
}

/**
 * A filed report: the brief, the tally, Act findings as cards, Try and Watch as rows, and Set aside folded.
 * A report with no findings says why in the brief and that nothing needs the builder.
 */
export function ReportBody({
  run,
  findings,
  projects,
  hashed,
  onOpenTask,
  onOpenRecord,
}: {
  readonly run: ResearchRunDto;
  readonly findings: readonly ResearchFindingDto[];
  readonly projects: readonly ProjectViewDto[];
  /** The finding a link's hash names, as its element's id. */
  readonly hashed: string | null;
  readonly onOpenTask: (taskId: TaskId) => void;
  readonly onOpenRecord: (record: RecordRef, label: string) => void;
}): ReactNode {
  // A link to a finding lands on it once the report is drawn.
  useEffect(() => {
    if (hashed !== null) document.getElementById(hashed)?.scrollIntoView({ block: 'start' });
  }, [hashed]);
  const act = findings.filter((f) => f.verdict === FindingVerdict.Act);
  const rows = [
    ...findings.filter((f) => f.verdict === FindingVerdict.Try),
    ...findings.filter((f) => f.verdict === FindingVerdict.Watch),
  ];
  const quiet = findings.length === 0;
  return (
    <Stack gap="xl">
      {run.state === ResearchRunState.CutShort ? (
        <Text fz={12} c="dimmed">
          {`${sentence(run.error ?? 'Cut short')} This is what it found by then.`}
        </Text>
      ) : null}
      {run.searchNote === null ? null : (
        <Group gap={6} wrap="nowrap" align="flex-start">
          <IconWorldOff
            size={14}
            stroke={1.5}
            color="var(--mantine-color-dimmed)"
            style={{ flex: 'none', marginTop: 1 }}
            aria-hidden
          />
          <Text fz={12} c="dimmed">
            {sentence(run.searchNote)}
          </Text>
        </Group>
      )}
      <Stack gap="sm">
        {run.brief === null ? null : (
          <Box fz={15} c="var(--mantine-color-bright)">
            <Markdown text={run.brief} />
          </Box>
        )}
        {quiet ? (
          <Text fz={13} c="dimmed">
            Nothing here needs you.
          </Text>
        ) : (
          <Tally run={run} findings={findings} />
        )}
      </Stack>
      {act.length === 0 ? null : (
        <Stack gap="sm" component="section" aria-labelledby="radar-act">
          <Head id="radar-act">Act</Head>
          <Stack gap="md">
            {act.map((finding) => (
              <FindingCard
                key={finding.id}
                finding={finding}
                run={run}
                projects={projects}
                onOpenTask={onOpenTask}
                onOpenRecord={onOpenRecord}
              />
            ))}
          </Stack>
        </Stack>
      )}
      {rows.length === 0 ? null : (
        <Stack gap="sm" component="section" aria-labelledby="radar-rows">
          <Head id="radar-rows">Try and watch</Head>
          <FindingRows
            findings={rows}
            run={run}
            projects={projects}
            hashed={hashed}
            onOpenTask={onOpenTask}
            onOpenRecord={onOpenRecord}
          />
        </Stack>
      )}
      <div id="radar-set-aside">
        <SetAside setAside={run.setAside} />
      </div>
    </Stack>
  );
}
