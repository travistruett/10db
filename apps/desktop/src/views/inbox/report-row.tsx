import { Skeleton, Text, UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { ReportWindowKind, type ReportDto } from '@10db/contracts';
import { useReport } from '../../daemon/report-queries';
import { ROW_HEIGHT_PX } from './inbox-row-list';
import classes from './report-row.module.css';

const decisionsWord = (n: number): string => `${String(n)} ${n === 1 ? 'decision' : 'decisions'}`;

/** The projects that something worth knowing or routine came from, in the order the Report lists them. */
function newsProjects(report: ReportDto): string[] {
  const names = [
    ...report.watchpoints.flatMap((g) => [...g.listed, ...g.additive].map((r) => r.project)),
    ...report.assumptions.map((a) => a.project),
    ...report.skipped.map((s) => s.project),
    ...report.settingsChanged.map((s) => s.project),
  ];
  return [...new Set(names)];
}

/**
 * The quiet half of the row: where the news is, not how much of it. A count of lines grows with every lane and
 * reads as a backlog; the projects it came from stay few and say where to look. After decisions it reads on from
 * them as a separate part ("3 decisions", "Updates in 2 projects"): the decisions come from every project, so
 * the sentence never makes them read as the news of the projects named.
 */
function newsWords(report: ReportDto): string {
  const projects = newsProjects(report);
  const [only] = projects;
  const afterDecisions = report.counts.decisions > 0;
  if (only === undefined) return afterDecisions ? 'Nothing else new' : 'Nothing new';
  const where = projects.length === 1 ? only : `${String(projects.length)} projects`;
  return `Updates in ${where}`;
}

/**
 * The Report's pinned row at the top of Open: a summary band, not a card, drawn above the list so the list's keys
 * never land on it. It leads with what needs the builder, decisions in yellow, and says only where the rest of the
 * news is. It is always drawn at the list's row height, with a placeholder while it loads, so the list never moves.
 */
export function ReportRow({ onOpen }: { readonly onOpen: () => void }) {
  const report = useReport(ReportWindowKind.SinceRead);
  const data = report.data;
  const decisions = data?.counts.decisions ?? 0;
  const news =
    data === undefined ? (report.error ? "Couldn't read what changed" : null) : newsWords(data);
  const summary = [decisions === 0 ? null : decisionsWord(decisions), news]
    .filter((part) => part !== null)
    .join(' ');
  return (
    <div className={classes['band']}>
      <UnstyledButton
        className={classes['row']}
        style={{ height: ROW_HEIGHT_PX }}
        data-inbox-keys-ignore
        aria-label={`Open the Report. Since you last looked: ${summary === '' ? 'loading' : summary}`}
        onClick={onOpen}
      >
        <span className={classes['head']}>
          <Text span fz={13} fw={600} c="bright" truncate>
            Since you last looked
          </Text>
          <IconChevronRight size={14} stroke={1.5} className={classes['chevron']} aria-hidden />
        </span>
        <span className={classes['line']}>
          {news === null ? (
            <Skeleton height={10} width="55%" radius="sm" />
          ) : (
            <>
              {decisions === 0 ? null : (
                <>
                  <span className={classes['decisions']}>{decisionsWord(decisions)}</span>
                  <Text span fz={12} c="dimmed" aria-hidden>
                    ·
                  </Text>
                </>
              )}
              <Text span fz={12} c="dimmed" truncate>
                {news}
              </Text>
            </>
          )}
        </span>
      </UnstyledButton>
    </div>
  );
}
