import type { NightReportDto, Notice } from '@10db/contracts';

const TOP_ROWS = 5;

const plural = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

const top = (title: string, rows: readonly string[]): string[] =>
  rows.length === 0 ? [] : [title, ...rows.slice(0, TOP_ROWS).map((r) => `- ${r}`)];

/**
 * What the 08:00 notice says of a night report: its counts as the line, the top of each list and the saved
 * file as the body. `day` names the morning, so a repeat of the same morning folds into one notice.
 */
export function morningNotice(
  report: Pick<
    NightReportDto,
    'decisionsNeeded' | 'assumptions' | 'setupHealth' | 'accounts' | 'path'
  >,
  day: string,
): Pick<Notice, 'key' | 'tone' | 'line' | 'body'> {
  const counts = [
    plural(report.decisionsNeeded.length, 'decision needed', 'decisions needed'),
    plural(report.assumptions.length, 'assumption made', 'assumptions made'),
    plural(report.setupHealth.length, 'setup problem', 'setup problems'),
  ];
  const plan = report.accounts.map((a) => {
    if (a.planSharePercent !== null)
      return `${a.label}: ${String(a.planSharePercent)}% of the plan`;
    if (a.noPlanLimit)
      return `${a.label}: ${String(a.tokens)} tokens, $${(a.costUsd ?? 0).toFixed(2)} (no plan limit)`;
    return `${a.label}: ${String(a.tokens)} Codex tokens`;
  });
  const body = [
    ...top(
      'Waiting on you:',
      report.decisionsNeeded.map((c) => `${c.project}: ${c.title}`),
    ),
    ...top(
      'Needs your hands:',
      report.setupHealth.map((c) => `${c.project}: ${c.title}`),
    ),
    ...top('Plan use:', plan),
    report.path === null
      ? 'The report file could not be saved.'
      : `The full report is saved at ${report.path}.`,
  ].join('\n');
  return {
    key: `night-report:${day}`,
    tone: report.decisionsNeeded.length > 0 || report.setupHealth.length > 0 ? 'warning' : 'info',
    line: `Night report: ${counts.join(', ')}`,
    body,
  };
}
