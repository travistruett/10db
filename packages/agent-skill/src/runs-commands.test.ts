import { mintId, QueueWaitKind } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { httpApi, runCommand, type CommandDeps } from './index';

const ASKED = mintId('Workstream');
const PRIVATE = 'PRIVATE-xyz';
const AT = '2026-01-01T00:00:00.000Z';

const wait = {
  kind: QueueWaitKind.Dependency,
  line: `for ${PRIVATE} to finish`,
  endless: false,
  since: AT,
  on: { taskId: mintId('Task'), workstreamId: null },
};

/** A run as `GET /workstreams/:id` answers it, as far as the three views read one. */
const run = {
  id: ASKED,
  taskId: mintId('Task'),
  taskTitle: PRIVATE,
  projectId: mintId('Project'),
  batchId: mintId('Batch'),
  state: 'QUEUED',
  attempt: 0,
  stepIndex: 0,
  steps: [],
  wait,
  notice: { key: 'claim', tone: 'info', line: PRIVATE, body: PRIVATE },
  pausedUntil: null,
};

/** Runs `workstream` against an app answering `body`; what it printed and the error's words. */
async function workstreamWith(
  body: string,
  flags: readonly string[],
  status = 200,
  reads: string[] = [],
) {
  const lines: string[] = [];
  const deps: CommandDeps = {
    // The network is the boundary: a fake fetch stands in for the app.
    api: httpApi({ base: 'http://127.0.0.1:1', token: 't' }, null, (url, init) => {
      reads.push(
        `${init?.method ?? 'GET'} ${new URL(url instanceof Request ? url.url : url).pathname}`,
      );
      return Promise.resolve(new Response(body, { status }));
    }),
    out: (line) => lines.push(line),
    cwd: '/',
    git: () => null,
    readFile: () => '',
    realpath: (path) => path,
    fileSize: () => 0,
  };
  try {
    await runCommand(['workstream', ASKED, ...flags], deps);
    return { error: null, out: lines.join('\n') };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), out: lines.join('\n') };
  }
}

const OTHER_RUN = '10db answered with another run than the one asked for; nothing is printed.';
const UNREADABLE =
  'The 10db app answered the run in a form this skill does not read, so nothing is printed.';

describe('workstream', () => {
  // Value: protects=no view passes off another run as the one asked for; fails_when=a view prints a reply
  // for a different run ID, or its words name that run; why_new=project scoping at the skill's boundary
  // (permissions, core); no_claim=the daemon ever answers so.
  it.each([[[]], [['--review']], [['--wait']], [['--implementation']], [['--review-note']]])(
    'refuses another run whole with %j',
    async (flags) => {
      const other = JSON.stringify({ ...run, id: mintId('Workstream') });
      expect(await workstreamWith(other, flags)).toEqual({ error: OTHER_RUN, out: '' });
    },
  );

  // Value: protects=a claim wait from an app that names no claim still reads, with none made up;
  // fails_when=the skill requires `claim` or works one out of the sentence; why_new=core pure rule over
  // what an agent follows a wait by, across app versions; no_claim=a current app omits nothing.
  it('--wait reads a claim wait that names no claim, and adds none', async () => {
    const older = {
      ...wait,
      kind: QueueWaitKind.Claim,
      line: 'for Alpha to finish with migrations',
    };
    const { error, out } = await workstreamWith(JSON.stringify({ ...run, wait: older }), [
      '--wait',
    ]);
    expect(error).toBeNull();
    expect(JSON.parse(out)).toHaveProperty('wait', older);
  });

  // Value: protects=a run is never reported as not waiting on a reply that doesn't say so;
  // fails_when=a missing or malformed wait, pause or notice reads as none, or a server's words are shown;
  // why_new=core pure rule over what an agent follows a wait by; no_claim=the daemon's own wait is right.
  const rows: { name: string; body: string; status?: number; error?: string }[] = [
    { name: 'no wait field', body: JSON.stringify({ ...run, wait: undefined }) },
    { name: 'no notice field', body: JSON.stringify({ ...run, notice: undefined }) },
    { name: 'no pause field', body: JSON.stringify({ ...run, pausedUntil: undefined }) },
    { name: 'no batch field', body: JSON.stringify({ ...run, batchId: undefined }) },
    {
      name: 'a wait with no target field',
      body: JSON.stringify({ ...run, wait: { ...wait, on: undefined } }),
    },
    {
      name: 'a target with no run field',
      body: JSON.stringify({ ...run, wait: { ...wait, on: { taskId: wait.on.taskId } } }),
    },
    {
      name: 'an unknown wait kind',
      body: JSON.stringify({ ...run, wait: { ...wait, kind: PRIVATE } }),
    },
    { name: 'a cut-off answer', body: JSON.stringify(run).slice(0, -1) },
    {
      name: 'a failed read',
      body: PRIVATE,
      status: 500,
      error: 'The 10db app could not answer the run read.',
    },
    { name: 'an unknown run', body: PRIVATE, status: 404, error: 'No run has that ID.' },
  ];
  it.each(rows)('--wait answers $name in fixed words and prints nothing', async (row) => {
    expect(await workstreamWith(row.body, ['--wait'], row.status)).toEqual({
      error: row.error ?? UNREADABLE,
      out: '',
    });
  });
});

const at = (hour: number) => `2026-01-01T0${String(hour)}:00:00.000Z`;

/** A step of a run's read, with everything the view must not print planted around the report. */
const step = (fields: object) => ({
  role: 'implement',
  personaName: PRIVATE,
  attempts: 0,
  startedAt: at(1),
  model: PRIVATE,
  reason: PRIVATE,
  providerSessionId: PRIVATE,
  result: null,
  ...fields,
});

const reported = (summary: string, attempt?: number) => ({
  summary,
  at: at(2),
  sessionId: mintId('Session'),
  ...(attempt === undefined ? {} : { attempt }),
});

const planned = { summary: PRIVATE, verdict: null, at: at(1), sessionId: mintId('Session') };

/** A run with these steps, and planted text in every other field that holds any. */
const runOf = (...steps: object[]) => ({
  ...run,
  state: 'FAILED',
  stepIndex: 0,
  failureReason: PRIVATE,
  accountId: PRIVATE,
  provider: PRIVATE,
  transcript: PRIVATE,
  steps,
});

const printed = (summary: string, attempt: number | null, current: boolean) => ({
  summary,
  at: at(2),
  attempt,
  current,
});

describe('workstream --implementation', () => {
  // Value: protects=an agent tells a current report from a stale one, from none and from a plan alone;
  // fails_when=the view dates a report otherwise than the run's own later steps are handed it, takes a plan
  // or a verdict for a report or a verdict for a plan, or prints a field it does not name, a local path
  // included; why_new=skill's token reading a model's text past its boundary (permissions, core);
  // no_claim=the report is true or the work landed.
  const rows: {
    name: string;
    steps: object[];
    hasPlan?: true;
    report: ReturnType<typeof printed> | null;
  }[] = [
    {
      name: 'a reported skip',
      steps: [step({ report: reported('Skipped: it already works.', 1) })],
      report: printed('Skipped: it already works.', 1, true),
    },
    {
      name: 'no report, past a verdict and a result that is no plan',
      steps: [step({ result: planned }), step({ role: 'review', result: planned })],
      report: null,
    },
    {
      name: "a Plan step's plan with no implementation report",
      steps: [step({ role: 'plan', result: planned }), step({})],
      hasPlan: true,
      report: null,
    },
    {
      name: "a build's own plan with no implementation report",
      steps: [step({ plansFirst: true, result: planned })],
      hasPlan: true,
      report: null,
    },
    {
      name: 'a report after a plan',
      steps: [step({ role: 'plan', result: planned }), step({ report: reported('Built.', 1) })],
      hasPlan: true,
      report: printed('Built.', 1, true),
    },
    {
      name: 'a report from an earlier try',
      steps: [step({ attempts: 1, report: reported('First try.', 1) })],
      report: printed('First try.', 1, false),
    },
    {
      name: 'a newer start that wrote nothing',
      steps: [step({ startedAt: at(3), report: reported('First try.', 1) })],
      report: printed('First try.', 1, false),
    },
    {
      name: 'a fresh report after a send-back, past a review verdict',
      steps: [
        step({
          attempts: 1,
          report: reported('Second try.', 2),
          earlierReports: [{ ...reported(PRIVATE, 1) }],
        }),
        step({ role: 'review', result: { ...planned, verdict: 'approve' } }),
      ],
      report: printed('Second try.', 2, true),
    },
    {
      name: 'a report with no attempt number',
      steps: [step({ attempts: 2, report: reported('Old row.') })],
      report: printed('Old row.', null, true),
    },
    {
      name: 'a report with no attempt number and a later start',
      steps: [step({ startedAt: at(3), report: reported('Old row.') })],
      report: printed('Old row.', null, false),
    },
    {
      name: 'local paths on several lines',
      steps: [
        step({
          report: reported(
            'Edited /Users/a/Library/Application Support/10db/x.ts\nlog: /private/tmp/y.log\nDone.',
            1,
          ),
        }),
      ],
      report: printed('Edited <local path>\nlog: <local path>\nDone.', 1, true),
    },
    {
      name: 'home paths, and tildes that are none',
      steps: [
        step({
          report: reported(
            [
              'Edited ~/Library/Application Support/10db/x.ts, ~/My Notes/a.md; (~/.10db/y.log)',
              'PATH=~/bin, `~/a` "~/b" \'~/c\'',
              'Kept ~5 min, a ~ b, x~/y, src/~/z, ./~/w, packages/db/a.ts',
              'https://example.test/~/guide',
            ].join('\n'),
            1,
          ),
        }),
      ],
      report: printed(
        [
          'Edited <local path>, <local path>; (<local path>)',
          'PATH=<local path>, `<local path>` "<local path>" \'<local path>\'',
          'Kept ~5 min, a ~ b, x~/y, src/~/z, ./~/w, packages/db/a.ts',
          'https://example.test/~/guide',
        ].join('\n'),
        1,
        true,
      ),
    },
  ];
  it.each(rows)('prints $name from one read', async (row) => {
    const answer = runOf(...row.steps);
    const reads: string[] = [];
    const got = await workstreamWith(JSON.stringify(answer), ['--implementation'], 200, reads);
    expect(got.error).toBeNull();
    expect(JSON.parse(got.out)).toStrictEqual({
      format: 1,
      workstreamId: ASKED,
      projectId: answer.projectId,
      taskId: answer.taskId,
      batchId: answer.batchId,
      state: 'FAILED',
      hasPlan: row.hasPlan ?? false,
      report: row.report,
    });
    expect(reads).toEqual([`GET /workstreams/${ASKED}`]);
  });

  const whole = step({ report: reported(PRIVATE, 1) });
  const refused: { name: string; body: string; status?: number; error?: string }[] = [
    { name: 'no steps field', body: JSON.stringify({ ...run, steps: undefined }) },
    { name: 'no attempts field', body: JSON.stringify(runOf({ ...whole, attempts: undefined })) },
    { name: 'no start field', body: JSON.stringify(runOf({ ...whole, startedAt: undefined })) },
    { name: 'no result field', body: JSON.stringify(runOf({ ...whole, result: undefined })) },
    { name: 'a null report', body: JSON.stringify(runOf({ ...whole, report: null })) },
    {
      name: 'a report with no time',
      body: JSON.stringify(runOf(step({ report: { ...reported(PRIVATE, 1), at: undefined } }))),
    },
    { name: 'a cut-off answer', body: JSON.stringify(runOf(whole)).slice(0, -1) },
    {
      name: 'a failed read',
      body: PRIVATE,
      status: 500,
      error: 'The 10db app could not answer the run read.',
    },
    { name: 'an unknown run', body: PRIVATE, status: 404, error: 'No run has that ID.' },
  ];
  it.each(refused)('answers $name in fixed words and prints nothing', async (row) => {
    expect(await workstreamWith(row.body, ['--implementation'], row.status)).toEqual({
      error: row.error ?? UNREADABLE,
      out: '',
    });
  });
});

/** A recorded result, with everything the review note must not print planted beside its summary. */
const verdictOf = (verdict: string | null, hour: number, summary: string, more: object = {}) => ({
  summary,
  verdict,
  at: at(hour),
  sessionId: mintId('Session'),
  findings: [{ blocking: false, location: PRIVATE, text: PRIVATE }],
  watchpointNotes: [{ path: PRIVATE, note: PRIVATE }],
  ...more,
});

const reviewStep = (fields: object) =>
  step({
    role: 'review',
    status: 'done',
    earlier: [],
    report: reported(PRIVATE, 1),
    ...fields,
  });

const build = (hour: number) =>
  reviewStep({
    role: 'implement',
    startedAt: at(hour),
    result: verdictOf(null, hour, PRIVATE),
  });

describe('workstream --review-note', () => {
  // Value: protects=an agent reads why the recorded review approved, and no other text of the run;
  // fails_when=the note picks another review than --review does, says it stands otherwise, or prints anything
  // but that review's summary, a local path included; why_new=skill's token reading a model's text past its
  // boundary (permissions, core); no_claim=the summary is true or says what was accepted.
  const rows: { name: string; steps: object[]; standing?: string; summary?: string }[] = [
    { name: 'no verdict', steps: [build(1), reviewStep({})] },
    {
      name: 'a current approval of a diagnostic, with a local path',
      steps: [
        build(1),
        reviewStep({
          result: verdictOf('approve', 3, 'Only the diagnostic: /Users/a/x.log and ~/x.log', {
            head: 'abc',
          }),
        }),
      ],
      standing: 'current',
      summary: 'Only the diagnostic: <local path> and <local path>',
    },
    {
      name: 'a plan review',
      steps: [reviewStep({ role: 'plan_review', result: verdictOf('approve', 3, 'Plan holds.') })],
      standing: 'current',
      summary: 'Plan holds.',
    },
    {
      name: 'a newer QA verdict than the review',
      steps: [
        reviewStep({ result: verdictOf('approve', 3, PRIVATE) }),
        reviewStep({ role: 'qa', result: verdictOf('approve', 4, 'Seen working.') }),
      ],
      standing: 'current',
      summary: 'Seen working.',
    },
    {
      name: 'an approval sent back',
      steps: [build(4), reviewStep({ result: verdictOf('approve', 3, 'Fine.') })],
      standing: 'sent_back',
      summary: 'Fine.',
    },
    {
      name: 'a rejection moved past',
      steps: [build(1), reviewStep({ result: verdictOf('reject', 3, 'Not this.') })],
      standing: 'moved_past',
      summary: 'Not this.',
    },
    {
      name: 'a rejection filed as follow-ups',
      steps: [
        build(1),
        reviewStep({
          result: verdictOf('reject', 3, 'Filed.', {
            followUps: [{ taskId: PRIVATE, title: PRIVATE }],
          }),
        }),
      ],
      standing: 'filed_as_follow_ups',
      summary: 'Filed.',
    },
    {
      name: 'an earlier result while the step runs again',
      steps: [
        build(1),
        reviewStep({
          status: 'running',
          startedAt: at(5),
          earlier: [verdictOf('reject', 2, PRIVATE), verdictOf('approve', 3, 'First round.')],
        }),
      ],
      standing: 'superseded',
      summary: 'First round.',
    },
  ];
  const reviewed = (answer: object, flag: string) =>
    workstreamWith(JSON.stringify(answer), [flag]).then(
      (got) =>
        (
          JSON.parse(got.out) as {
            review: Record<'step' | 'standing' | 'verdict' | 'recordedAt' | 'head', unknown> | null;
          }
        ).review,
    );
  it.each(rows)('prints $name from one read, as --review picks it', async (row) => {
    const answer = runOf(...row.steps);
    const reads: string[] = [];
    const got = await workstreamWith(JSON.stringify(answer), ['--review-note'], 200, reads);
    expect(got.error).toBeNull();
    const full = await reviewed(answer, '--review');
    expect(JSON.parse(got.out)).toStrictEqual({
      format: 1,
      workstreamId: ASKED,
      projectId: answer.projectId,
      taskId: answer.taskId,
      batchId: answer.batchId,
      state: 'FAILED',
      review:
        full === null
          ? null
          : {
              step: full.step,
              standing: row.standing,
              verdict: full.verdict,
              recordedAt: full.recordedAt,
              head: full.head,
              summary: row.summary,
            },
    });
    expect(full?.standing).toBe(row.standing);
    expect(got.out).not.toContain(PRIVATE);
    expect(reads).toEqual([`GET /workstreams/${ASKED}`]);
  });

  const whole = reviewStep({ result: verdictOf('approve', 3, PRIVATE) });
  const broken = (result: object) =>
    JSON.stringify(
      runOf(reviewStep({ result: { ...verdictOf('approve', 3, PRIVATE), ...result } })),
    );
  const refused: { name: string; body: string; status?: number; error?: string }[] = [
    { name: 'no steps field', body: JSON.stringify({ ...run, steps: undefined }) },
    { name: 'no batch field', body: JSON.stringify({ ...runOf(whole), batchId: undefined }) },
    { name: 'no start field', body: JSON.stringify(runOf({ ...whole, startedAt: undefined })) },
    { name: 'no result field', body: JSON.stringify(runOf({ ...whole, result: undefined })) },
    { name: 'no earlier field', body: JSON.stringify(runOf({ ...whole, earlier: undefined })) },
    { name: 'a bad timestamp', body: broken({ at: PRIVATE }) },
    { name: 'no summary', body: broken({ summary: undefined }) },
    { name: 'an unknown verdict', body: broken({ verdict: PRIVATE }) },
    { name: 'a cut-off answer', body: JSON.stringify(runOf(whole)).slice(0, -1) },
    {
      name: 'a refused read',
      body: PRIVATE,
      status: 403,
      error: 'The 10db app could not answer the run read.',
    },
    { name: 'an unknown run', body: PRIVATE, status: 404, error: 'No run has that ID.' },
  ];
  it.each(refused)('answers $name in fixed words and prints nothing', async (row) => {
    expect(await workstreamWith(row.body, ['--review-note'], row.status)).toEqual({
      error: row.error ?? UNREADABLE,
      out: '',
    });
  });
});
