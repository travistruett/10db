import { Group, Text, UnstyledButton } from '@mantine/core';
import { IconFileDescription } from '@tabler/icons-react';
import { ReportWindowKind, type ReportDto } from '@10db/contracts';
import { useReport } from '../../daemon/report-queries';
import classes from './report-row.module.css';

/** The words of the pinned row's counts, in the order the Report reads: decisions, worth knowing, routine. */
export function reportCountsLine(counts: ReportDto['counts']): string {
  return [
    `${String(counts.decisions)} ${counts.decisions === 1 ? 'decision' : 'decisions'}`,
    `${String(counts.worthKnowing)} worth knowing`,
    `${String(counts.routine)} routine`,
  ].join(' · ');
}

/**
 * The Report's pinned row at the top of Open: its own band, not a card, drawn above the list so the list's
 * keys never land on it. It says what changed since the builder last looked, and opens the Report. With
 * nothing new it draws nothing.
 */
export function ReportRow({ onOpen }: { readonly onOpen: () => void }) {
  const report = useReport(ReportWindowKind.SinceRead).data;
  if (report === undefined) return null;
  const { counts } = report;
  if (counts.decisions + counts.worthKnowing + counts.routine === 0) return null;
  return (
    <UnstyledButton
      className={classes['row']}
      data-inbox-keys-ignore
      aria-label={`Open the Report. Since you last looked: ${reportCountsLine(counts)}`}
      onClick={onOpen}
    >
      <Group gap={8} wrap="nowrap" align="flex-start">
        <IconFileDescription size={16} stroke={1.6} className={classes['mark']} />
        <div style={{ minWidth: 0 }}>
          <Text fz={12} fw={600}>
            Since you last looked
          </Text>
          <Text fz={12} c="dimmed">
            {reportCountsLine(counts)}
          </Text>
        </div>
      </Group>
    </UnstyledButton>
  );
}
