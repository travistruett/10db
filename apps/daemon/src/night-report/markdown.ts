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
      (p.targetNotMetLandings > 0
        ? `, and ${String(p.targetNotMetLandings)} landed but did not meet a target 10db timed at landing`
        : '') +
      (p.targetUnreadLandings > 0
        ? `, and ${String(p.targetUnreadLandings)} landed with a target 10db could not read at landing`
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

const SECTION_ROWS = 15;

function lineList(title: string, empty: string, rows: readonly string[]): string[] {
  if (rows.length === 0) return [`## ${title}`, '', empty, ''];
  const shown = rows.slice(0, SECTION_ROWS).map((r) => `- ${r}`);
  const more = rows.length - shown.length;
  return [`## ${title}`, '', ...shown, ...(more > 0 ? [`- and ${String(more)} more`] : []), ''];
}

/** One account's line: a plan shows its share of the limit, a keyed or Bedrock account tokens and dollars. */
function accountLine(a: NightReportDto['accounts'][number]): string {
  const sessions = `${String(a.sessions)} session${a.sessions === 1 ? '' : 's'}`;
  if (a.planSharePercent !== null)
    return `${a.label} (Claude plan): ${String(a.planSharePercent)}% of the plan's limit, ${sessions}.`;
  if (a.noPlanLimit)
    return `${a.label} (no plan limit): ${String(a.tokens)} tokens, $${(a.costUsd ?? 0).toFixed(2)}, ${sessions}.`;
  return `${a.label} (Codex plan): ${String(a.tokens)} Codex tokens, ${sessions}.`;
}

type Report = Omit<NightReportDto, 'since' | 'until' | 'generatedAt' | 'markdown' | 'path'>;

function reviewRoundLines({ tasks, rows, raised }: NightReportDto['reviewRounds']): string[] {
  const title = '## Review rounds';
  if (tasks === 0) return [title, '', 'No task has a review or QA verdict yet.', ''];
  return [
    title,
    '',
    `The ${String(tasks)} tasks with the newest review or QA verdict, whatever this report's window:`,
    '',
    ...table(
      [
        'role',
        'rigor',
        'round',
        'verdicts',
        'rejections',
        'blocking',
        'non-blocking',
        'tasks stopping here',
        'left rejected',
        'repeat',
        'from the fix',
        'new risk',
        'missed instance',
        'unclassified',
      ],
      rows.map((r) =>
        [
          r.role,
          r.rigor,
          r.round,
          r.verdicts,
          r.rejections,
          r.blocking,
          r.nonBlocking,
          r.stopped,
          r.endedRejected,
          r.repeat,
          r.fromFix,
          r.newRisk,
          r.missed,
          r.unclassified,
        ].map(String),
      ),
    ),
    '',
    raised.length === 0
      ? 'These counts change no default review rounds.'
      : `These counts raise the default review rounds: ${raised.map((r) => `${r.rigor} to ${String(r.reviewRounds)}`).join(', ')}. A playbook row of your own still wins.`,
    '',
  ];
}

function stoppedRunLines(runs: NightReportDto['stoppedRuns']): string[] {
  const title = '## Stopped runs';
  const per = (count: number, of: number, what: string): string =>
    of === 0 ? '' : `, ${String(Math.round((count / of) * 100) / 100)} for each ${what}`;
  const asked = `Tasks finished in the same time: ${String(runs.tasksFinished)}. Cards you had to decide: ${String(runs.decisions)}${per(runs.decisions, runs.tasksFinished, 'of them')}. Runs 10db couldn't finish: ${String(runs.couldNotFinish)}${per(runs.couldNotFinish, runs.tasksFinished, 'of them')}.`;
  if (runs.stopped === 0)
    return [title, '', 'No run stopped in the last two weeks.', '', asked, ''];
  const finished = runs.finishedFirstTry + runs.finishedLater;
  const over = runs.stopped - runs.going;
  return [
    title,
    '',
    `Runs that stopped and were 10db's to finish since ${localStamp(new Date(runs.since))}, whatever this report's window: ${String(runs.stopped)}.`,
    '',
    `- Finished by 10db itself: ${String(finished)} (${String(runs.finishedFirstTry)} on the first try, ${String(runs.finishedLater)} on the second).`,
    `- Couldn't finish: ${String(runs.couldNotFinish)}${runs.oldestUnfinishedAt === null ? '' : `, the oldest since ${localStamp(new Date(runs.oldestUnfinishedAt))}`}.`,
    `- Taken over by you or an agent: ${String(runs.takenOver)}.`,
    `- Still going: ${String(runs.going)}.`,
    `- What the tries used, except on runs taken over: ${String(runs.sessions)} sessions${per(runs.sessions, finished, 'run they finished')}, ${String(runs.minutes)} minutes${per(runs.minutes, finished, 'run they finished')}.`,
    '',
    asked,
    '',
    over === 0
      ? 'None has settled yet.'
      : `10db finished ${String(finished)} of the ${String(over)} that settled. Under half, over two weeks or 20 stops, means it isn't worth keeping.`,
    '',
  ];
}

/** What the morning needs, ahead of the figures. */
function morningLines(report: Report): string[] {
  const card = (c: { project: string; title: string }): string => `${c.project}: ${c.title}`;
  return [
    ...lineList('Decisions needed', 'Nothing is waiting on you.', report.decisionsNeeded.map(card)),
    ...lineList(
      'Assumptions made',
      'No lane assumed an answer.',
      report.assumptions.map((a) => `${a.project}: ${a.question} (${a.fact})`),
    ),
    ...lineList(
      'Skipped while you were away',
      'Nothing was skipped with no one to answer.',
      report.skipped.map(card),
    ),
    // Left out when empty, so the heading is never read as a claim that no settings changed.
    ...(report.settingsChanged.length === 0
      ? []
      : lineList('Settings changed while you were away', '', report.settingsChanged.map(card))),
    ...lineList('Setup health', 'Nothing needs your hands.', report.setupHealth.map(card)),
    ...lineList(
      'Plan use per account',
      'No account ran a session.',
      report.accounts.map(accountLine),
    ),
  ];
}

export function renderMarkdown(report: Report, window: { since: Date; until: Date }): string {
  const lines = [
    `# Night report: ${localStamp(window.since)} to ${localStamp(window.until)}`,
    '',
    `**Binding constraint:** ${report.constraint}`,
    '',
    ...morningLines(report),
    ...report.projects.flatMap(projectSection),
    ...reviewRoundLines(report.reviewRounds),
    ...stoppedRunLines(report.stoppedRuns),
    '## What this report cannot say yet',
    '',
    ...report.notes.map((n) => `- ${n}`),
    '',
  ];
  return lines.join('\n');
}
