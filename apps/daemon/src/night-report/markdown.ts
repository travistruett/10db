import type { NightReportDto, NightReportProject } from '@10db/contracts';

const ROOT_ROWS = 30;
const REASON_ROWS = 8;

const two = (n: number): string => String(n).padStart(2, '0');

/** `2026-12-05 08:00`, in the Mac's local time. */
export function localStamp(date: Date): string {
  return `${String(date.getFullYear())}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

const hours = (minutes: number): string => (minutes / 60).toFixed(1);
const orDash = (n: number | null, unit = ''): string => (n === null ? '-' : `${String(n)}${unit}`);
const cell = (text: string): string => text.replace(/\|/g, '/').replace(/\s+/g, ' ');

function table(head: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [
    `| ${head.join(' | ')} |`,
    `|${head.map(() => '---').join('|')}|`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ];
}

function projectSection(p: NightReportProject): string[] {
  const out: string[] = [`## ${p.name}`, ''];
  out.push(
    `- Verified landings: **${String(p.verifiedLandings)}** root outcomes` +
      (p.unverifiedLandings > 0
        ? `, and ${String(p.unverifiedLandings)} landed without a green check on the landed change`
        : '') +
      ` (${p.delivery === 'pull_request' ? 'pull-request delivery' : 'local delivery'}).`,
    `- Hours from first queued to landed: median ${orDash(p.lead.median)}, p90 ${orDash(p.lead.p90)}.`,
    `- Loop-filed runs counted as cost: ${String(p.loopFiledRuns)}` +
      (p.loopFiledRunsWithoutRoot > 0
        ? ` (${String(p.loopFiledRunsWithoutRoot)} with no root outcome to credit)`
        : '') +
      '.',
    `- False successes (Done after review rounds ran out with a rejection): ${String(p.falseSuccesses)}.`,
    '',
  );
  if (p.groups.length > 0) {
    out.push('Runs created in the window, per provider:', '');
    out.push(
      ...table(
        [
          'provider',
          'runs',
          'done',
          'failed',
          'cancelled (builder)',
          'sessions/run',
          'hand-offs/run',
          'checks/run',
          'check min/run',
          'check fail %',
          'lead h median',
          'lead h mean (done)',
        ],
        p.groups.map((g) => [
          g.provider,
          String(g.runs),
          String(g.done),
          String(g.failed),
          `${String(g.cancelled)} (${String(g.cancelledByBuilder)})`,
          String(g.sessionsPerRun),
          String(g.handoffsPerRun),
          String(g.checksPerRun),
          String(g.checkMinutesPerRun),
          String(g.checkFailurePercent),
          orDash(g.leadHoursMedian),
          orDash(g.leadHoursMeanDone),
        ]),
      ),
      '',
    );
  }
  if (p.roots.length > 0) {
    out.push(
      `Root outcomes (whole cost, follow-ups included; ${String(Math.min(p.roots.length, ROOT_ROWS))} of ${String(p.roots.length)}):`,
      '',
    );
    out.push(
      ...table(
        [
          'outcome',
          'landing',
          'lead h',
          'runs',
          'follow-up runs',
          'sessions',
          'hand-offs',
          'check min',
          'plan %',
          'codex tokens',
        ],
        p.roots
          .slice(0, ROOT_ROWS)
          .map((r) => [
            cell(r.title.slice(0, 80)),
            r.landing,
            orDash(r.leadHours),
            String(r.runs),
            String(r.followUpRuns),
            String(r.sessions),
            String(r.handoffs),
            String(r.checkMinutes),
            String(r.planSharePercent),
            String(r.codexTokens),
          ]),
      ),
      '',
    );
  }
  const list = (label: string, items: readonly { name: string; count: number }[]): void => {
    if (items.length === 0) return;
    const shown = items.slice(0, REASON_ROWS).map((i) => `${i.name} ${String(i.count)}`);
    const rest = items.slice(REASON_ROWS).reduce((s, i) => s + i.count, 0);
    out.push(`- ${label}: ${shown.join('; ')}${rest > 0 ? `; other ${String(rest)}` : ''}.`);
  };
  list('Hand-offs by cause', p.handoffCauses);
  list('Asks opened (cards you decide)', p.asksByKind);
  list('Other cards opened (statuses and rule cards)', p.otherCardsByKind);
  list('Stopped runs', p.stopped);
  out.push(
    `- Check failures: ${String(p.checkFailures.total)} (passed on a rerun: ${String(p.checkFailures.flaky)}; own or base: ${String(p.checkFailures.ownOrBase)}).`,
  );
  if (p.heldHours.length > 0)
    out.push(`- HELD hours: ${p.heldHours.map((h) => `${h.name} ${String(h.hours)}`).join('; ')}.`);
  const l = p.lanes;
  out.push(
    `- Lanes (limit ${String(l.laneCap)}): ${String(l.averageActiveLanes)} running on average.` +
      ` Idle minutes with a free lane and eligible work: **${String(l.idleLaneMinutesWithEligibleWork)}** (${hours(l.idleLaneMinutesWithEligibleWork)} h).` +
      ` Queued work with a free lane but everything blocked: ${hours(l.blockedMinutes)} h; at the project's limit: ${hours(l.minutesAtProjectCap)} h; machine lanes full: ${hours(l.minutesMachineLanesFull)} h; no queued work: ${hours(l.minutesNoQueuedWork)} h.` +
      ` Oldest ready run waited ${l.oldestReadyMinutes === null ? 'none' : `${hours(l.oldestReadyMinutes)} h`} at the end.`,
    '',
  );
  return out;
}

export function renderMarkdown(
  report: Pick<NightReportDto, 'projects' | 'constraint' | 'notes'>,
  window: { since: Date; until: Date },
): string {
  const lines = [
    `# Night report: ${localStamp(window.since)} to ${localStamp(window.until)}`,
    '',
    `**Binding constraint:** ${report.constraint}`,
    '',
    ...report.projects.flatMap(projectSection),
    '## What this report cannot say yet',
    '',
    ...report.notes.map((n) => `- ${n}`),
    '',
  ];
  return lines.join('\n');
}
