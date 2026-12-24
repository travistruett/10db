import {
  BatchState,
  EventType,
  EvidenceKind,
  ExternalKind,
  LinearEventKind,
  MAX_STEP_SUMMARY,
  mintId,
  SkipKind,
  SkipSource,
  StepRole,
  StepStatus,
  ToolAccess,
  Verdict,
  type BatchId,
  type LinearPostDto,
  type StepFinding,
  type StepResult,
  type TaskDto,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import {
  createTestStore,
  enqueueLinearPost,
  insertBatch,
  insertEvidence,
  insertTask,
  insertWorkstream,
  patchBatch,
  patchWorkstream,
  recordSkip,
  seedProject,
  transitionBatch,
  type Json,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readReporterFacts, reporterBrief } from './reporter-brief';

const AT = '2026-01-02T03:04:05.000Z';

let close: () => void;
let store: Store;
let task: TaskDto;
let run: WorkstreamId;
let batch: BatchId;

beforeEach(() => {
  const test = createTestStore();
  store = test.store;
  close = test.close;
  const project = seedProject(store);
  task = store.write((ctx) =>
    insertTask(ctx, project.id, {
      title: 'Send reminders',
      acceptanceCriteria: ['a reminder is sent'],
      areas: ['api'],
      external: {
        kind: ExternalKind.Linear,
        id: 'AMP-1',
        issueId: 'issue-1',
        url: 'https://linear.app/ampsio/issue/AMP-1',
      },
    }),
  ).value;
  batch = store.write((ctx) => {
    const { id } = insertBatch(ctx, { projectId: project.id, title: 'Both', baseBranch: 'main' });
    return transitionBatch(ctx, id, { to: BatchState.Open });
  }).value.id;
  run = store.write((ctx) =>
    insertWorkstream(ctx, task.id, {
      batchId: batch,
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    }),
  ).value.id;
});
afterEach(() => {
  close();
});

const step = (patch: Partial<WorkstreamStep>): WorkstreamStep => ({
  role: StepRole.Implement,
  personaId: null,
  personaName: 'Implementer',
  tools: ToolAccess.Edit,
  profileId: null,
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  need: 50,
  setting: null,
  chosenByBuilder: false,
  reason: 'test',
  overBudget: false,
  pinned: false,
  status: StepStatus.Done,
  attempts: 0,
  startedAt: null,
  sessionFloor: 0,
  result: null,
  earlier: [],
  sentBack: 0,
  ...patch,
});

const built = (summary: string): WorkstreamStep =>
  step({ report: { summary, sessionId: mintId('Session'), at: AT } });

const checked = (patch: Partial<NonNullable<WorkstreamStep['result']>>): WorkstreamStep =>
  step({
    role: StepRole.Qa,
    personaName: 'QA',
    result: {
      summary: 'Checked.',
      verdict: Verdict.Approve,
      sessionId: mintId('Session'),
      at: AT,
      ...patch,
    },
  });

const setSteps = (...steps: WorkstreamStep[]): void => {
  store.write((ctx) => {
    patchWorkstream(ctx, run, null, { steps });
  });
};

const command = (
  kind: typeof EvidenceKind.Gate | typeof EvidenceKind.Agent,
  line: string,
  exitCode: number,
): void => {
  store.write((ctx) =>
    insertEvidence(ctx, {
      workstreamId: run,
      kind,
      command: line,
      exitCode,
      summary: 'Check',
      logPath: null,
      commitShas: [],
    }),
  );
};

const accepted = (): void => {
  store.write((ctx) =>
    insertEvidence(ctx, {
      workstreamId: run,
      kind: EvidenceKind.Acceptance,
      command: null,
      exitCode: null,
      summary: 'Acceptance',
      logPath: null,
      commitShas: [],
      detail: {
        criteria: [{ criterion: 'a reminder is sent', verdict: 'met', note: 'read as met' }],
        unasked: null,
        sentBack: false,
        reviewFollows: true,
        tryIt: false,
      },
    }),
  );
};

/** The brief as both hand-overs get it, which differ only in how a comment reaches Linear. */
const briefs = (posts: readonly LinearPostDto[] = []): string[] =>
  [true, false].map((direct) => reporterBrief(readReporterFacts(store.db, task.id, posts, direct)));

/** A review step under the same name as every other one, holding its readings oldest first. */
const reviewed = (role: StepRole, ...readings: StepResult[]): WorkstreamStep =>
  step({
    role,
    personaName: 'Reviewer',
    earlier: readings.slice(0, -1),
    result: readings.at(-1) ?? null,
  });

const reading = (
  verdict: Verdict,
  minute: number,
  summary: string,
  findings?: StepFinding[],
): StepResult => ({
  summary,
  verdict,
  sessionId: mintId('Session'),
  at: `2026-01-02T03:0${String(minute)}:00.000Z`,
  ...(findings === undefined ? {} : { findings }),
});

const commit = (sha: string): void => {
  store.write((ctx) => {
    ctx.emit({
      type: EventType.CommitRecorded,
      entityType: 'workstream',
      entityId: run,
      data: { sha, paths: ['api/send.ts'], alreadyCommitted: false },
    });
  });
};

const skipped = (summary: string): void => {
  store.write((ctx) => {
    recordSkip(ctx, {
      workstreamId: run,
      sessionId: null,
      toolName: 'Bash',
      toolUseId: 'tu-1',
      callKey: 'ck-1',
      summary,
      kind: SkipKind.Classifier,
      limit: null,
      reason: 'not sure',
      source: SkipSource.TendbJudge,
      programKey: summary,
    });
  });
};

const owed = (event: LinearEventKind, detail: Record<string, Json>): LinearPostDto => {
  const post = store.write((ctx) =>
    enqueueLinearPost(ctx, {
      taskId: task.id,
      projectId: task.projectId,
      event,
      dedupeKey: event,
      attempt: 1,
      detail: { workstreamId: run, ...detail },
      dueAt: AT,
    }),
  ).value;
  if (post === null) throw new Error('the update was not queued');
  return post;
};

/** What 10db says in its own voice: the brief without the blocks of recorded text. */
const trusted = (brief: string): string => brief.replace(/<data [\s\S]*?<\/data>/g, '');

const verdictHeadings = (brief: string): string[] =>
  trusted(brief)
    .split('\n')
    .filter((line) => / verdict, step \d/.test(line));

describe('the reporter brief says which stage gave each verdict, and claims no merge', () => {
  it('labels code review and QA by their steps when no plan was reviewed', () => {
    setSteps(
      built('Built the reminder.'),
      reviewed(
        StepRole.Review,
        reading(Verdict.Reject, 1, '1. BLOCKING api/send.ts:4 sends twice'),
        reading(Verdict.Approve, 2, 'It sends once now.'),
      ),
      reviewed(StepRole.Qa, reading(Verdict.Approve, 3, 'The plan command was skipped.')),
    );
    skipped('make plan');
    commit('a'.repeat(40));
    commit('b'.repeat(40));
    for (const brief of briefs()) {
      expect(verdictHeadings(brief)).toEqual([
        'QA verdict, step 3, the latest reading of that step (approve, 2026-01-02T03:03:00.000Z):',
        'Code review verdict, step 2, the latest reading of that step (approve, 2026-01-02T03:02:00.000Z):',
        'Code review verdict, step 2, an earlier reading that a later one replaced (reject, 2026-01-02T03:01:00.000Z):',
      ]);
      const facts = trusted(brief).slice(trusted(brief).indexOf('\nRun 1:'));
      expect(facts).not.toMatch(/plan/i);
      expect(facts).not.toContain('Open findings');
      expect(brief).toContain('sends twice');
      expect(brief).toContain('Skipped: make plan');
      expect(facts).toContain('the last recorded is bbbbbbb');
      expect(facts).toContain('neither a merge nor a landing');
      expect(brief).not.toContain('which landed');
      expect(brief).not.toContain('Name the landed commit');
      expect(brief).toContain('Pull request: none');
    }
  });

  it('keeps a plan review apart from code review and QA, with what is still open', () => {
    const noisy = {
      blocking: false,
      location: null,
      text: 'The log line is noisy.',
      earlier: null,
      fromFix: false,
      newRisk: null,
    };
    setSteps(
      reviewed(StepRole.PlanReview, reading(Verdict.Approve, 1, 'The plan covers both.')),
      built('Built both reminders.'),
      reviewed(
        StepRole.Review,
        reading(Verdict.Reject, 2, '1. BLOCKING api/send.ts:4 sends twice'),
        reading(Verdict.Approve, 3, 'It sends once now.', [noisy]),
      ),
      reviewed(StepRole.Qa, reading(Verdict.Reject, 4, '1. BLOCKING the second never arrives')),
    );
    commit('a'.repeat(40));
    for (const brief of briefs()) {
      expect(verdictHeadings(brief).map((line) => line.split(' (')[0])).toEqual([
        'QA verdict, step 4, the latest reading of that step',
        'Code review verdict, step 3, the latest reading of that step',
        'Code review verdict, step 3, an earlier reading that a later one replaced',
        'Plan review verdict, step 1, the latest reading of that step',
      ]);
      expect(trusted(brief)).toContain('Open findings, QA, step 4:');
      expect(trusted(brief)).not.toContain('Open findings, code review');
      expect(trusted(brief)).toContain('Left open, code review, step 3:');
      expect(brief).toContain('- BLOCKING: BLOCKING the second never arrives');
      expect(brief).toContain('- not blocking: The log line is noisy.');
      expect(brief).toContain('sends twice');
      expect(brief).toContain('No gate ran.');
    }

    // Only the event that confirms a merge or a landing carries where the work went.
    const prUrl = 'https://github.com/a/b/pull/1';
    store.write((ctx) => patchBatch(ctx, batch, { prUrl }));
    for (const brief of briefs([owed(LinearEventKind.PrMerged, { prUrl })])) {
      expect(brief).toContain(`pr_merged, attempt 1, {"prUrl":"${prUrl}"}`);
      expect(brief).not.toContain('which landed');
    }
    const landing = { baseBranch: 'main', commit: 'c'.repeat(40) };
    for (const brief of briefs([owed(LinearEventKind.Landed, landing)])) {
      expect(brief).toContain(`landed, attempt 1, ${JSON.stringify(landing)}`);
      expect(brief).toContain('neither a merge nor a landing');
    }

    // A rejection the judge let through is no task's, so the brief is where its blocker is told.
    const waits = { ...noisy, blocking: true, text: 'The retry is slow.' };
    setSteps(
      built('Built both reminders.'),
      reviewed(StepRole.Review, {
        ...reading(Verdict.Reject, 2, 'One thing can be better.', [waits]),
        followUps: [],
      }),
    );
    for (const brief of briefs())
      expect(brief).toContain(
        '- left as it is, though the review called it blocking: The retry is slow.',
      );
  });
});

describe('the reporter brief keeps what a run did not verify', () => {
  it('keeps a deferral, a browser failure and missing checks through a passing gate and approval', () => {
    const deferred = 'The second reminder is deferred until the cadence is decided.';
    setSteps(
      built(`${'Built the first reminder. '.repeat(300)}${deferred}`),
      checked({
        summary: 'The change is accepted.',
        findings: [
          {
            blocking: false,
            location: null,
            text: 'Browser sign-in returned 404.',
            earlier: null,
            fromFix: false,
            newRisk: null,
          },
        ],
      }),
    );
    command(EvidenceKind.Agent, 'pnpm exec vitest run src/api', 1);
    command(EvidenceKind.Gate, 'make gate', 0);
    for (const brief of briefs()) {
      expect(brief).toContain(deferred);
      expect(brief).toMatch(/\[\d+ characters cut here/);
      expect(brief).toContain('Browser sign-in returned 404.');
      expect(brief).toContain('`pnpm exec vitest run src/api`, failed, exit 1');
      expect(brief).toContain('`make gate`, exit 0');
      expect(brief).toContain('Acceptance reading: none recorded');
      expect(brief).toContain('Browser result: none recorded');
    }
  });

  it('reads an empty record as unknown, never as verified', () => {
    setSteps(built('The writer hooks are missing, so no checks ran.'));
    for (const brief of briefs()) {
      expect(brief).toContain('The writer hooks are missing, so no checks ran.');
      expect(brief).toContain('No gate ran.');
      expect(brief).toContain('Review verdicts: none recorded');
      expect(brief).toContain('Acceptance reading: none recorded');
      expect(brief).toContain('Browser result: none recorded');
      expect(brief).not.toContain('nothing recorded');
      expect(brief).not.toContain('Open findings: none');
    }
    setSteps();
    for (const brief of briefs()) expect(brief).toContain('Implementation report: none recorded');
  });

  it('keeps what an earlier build session wrote, and says when its report was not kept', () => {
    const deferred = 'The second reminder is deferred until the cadence is decided.';
    const report = (summary: string, attempt: number) => ({
      summary,
      sessionId: mintId('Session'),
      at: AT,
      attempt,
    });
    setSteps(
      step({ attempts: 1, earlierReports: [report(deferred, 1)], report: report('Fixed.', 2) }),
    );
    for (const brief of briefs()) {
      expect(brief.indexOf(deferred)).toBeGreaterThan(-1);
      expect(brief.indexOf('Fixed.')).toBeGreaterThan(brief.indexOf(deferred));
      expect(brief).not.toContain('kept no report');
    }
    setSteps(step({ attempts: 1, report: report('Fixed.', 2) }));
    for (const brief of briefs()) expect(brief).toContain('Build attempt 1 kept no report');
    // The runner stores only the start of a report this long, so its end is gone before the brief reads it.
    setSteps(built('x'.repeat(MAX_STEP_SUMMARY)));
    for (const brief of briefs()) expect(brief).toContain('cut off when it was recorded');
  });

  it('gives a complete success its passing check and criteria, with no gap line', () => {
    setSteps(built('Built both reminders.'), checked({ summary: 'Both reminders send.' }));
    command(EvidenceKind.Gate, 'make gate', 0);
    accepted();
    for (const brief of briefs()) {
      expect(brief).toContain('`make gate`, exit 0');
      expect(brief).toContain('met: a reminder is sent');
      expect(brief).not.toContain('<data name="recorded-gaps">');
      expect(brief).not.toContain('Acceptance reading: none recorded');
    }
  });
});
