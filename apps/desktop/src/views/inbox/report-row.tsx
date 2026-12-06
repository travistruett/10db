import { Group, Text, UnstyledButton } from '@mantine/core';
import { IconChevronRight, IconFileDescription } from '@tabler/icons-react';
import { ReportWindowKind, type ReportDto } from '@10db/contracts';
import { useReport } from '../../daemon/report-queries';
import classes from './report-row.module.css';

const decisionsWord = (n: number): string => `${String(n)} ${n === 1 ? 'decision' : 'decisions'}`;

/** The words of the pinned row's counts, in the order the Report reads: decisions, worth knowing, routine. */
export function reportCountsLine(counts: ReportDto['counts']): string {
  return [
    decisionsWord(counts.decisions),
    `${String(counts.worthKnowing)} worth knowing`,
    `${String(counts.routine)} routine`,
  ].join(' · ');
}

/**
 * The Report's pinned row at the top of Open: a summary band, not a card, drawn above the list so the list's keys
 * never land on it. Its counts lead with what needs the builder: decisions in yellow, then what is worth knowing,
 * then routine, dimmed; a count of 0 is left out. With nothing new it draws nothing.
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
      <Group gap={8} wrap="nowrap">
        <IconFileDescription size={16} stroke={1.5} className={classes['mark']} aria-hidden />
        <Text fz={13} fw={600} c="bright">
          Since you last looked
        </Text>
        <IconChevronRight size={14} stroke={1.5} className={classes['chevron']} aria-hidden />
      </Group>
      <Group gap={12} mt={4} pl={24} wrap="wrap" fz={12} lh={1.4}>
        {counts.decisions === 0 ? null : (
          <span className={classes['decisions']}>{decisionsWord(counts.decisions)}</span>
        )}
        {counts.worthKnowing === 0 ? null : (
          <Text span fz={12}>
            {`${String(counts.worthKnowing)} worth knowing`}
          </Text>
        )}
        {counts.routine === 0 ? null : (
          <Text span fz={12} c="dimmed">
            {`${String(counts.routine)} routine`}
          </Text>
        )}
      </Group>
    </UnstyledButton>
  );
}
