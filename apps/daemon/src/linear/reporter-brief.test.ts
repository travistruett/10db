import {
  EvidenceKind,
  ExternalKind,
  MAX_STEP_SUMMARY,
  mintId,
  StepRole,
  StepStatus,
  ToolAccess,
  Verdict,
  type TaskDto,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import {
  createTestStore,
  insertEvidence,
  insertTask,
  insertWorkstream,
  patchWorkstream,
  seedProject,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readReporterFacts, reporterBrief } from './reporter-brief';

const AT = '2026-01-02T03:04:05.000Z';

let close: () => void;
let store: Store;
let task: TaskDto;
let run: WorkstreamId;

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
  run = store.write((ctx) =>
    insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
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
const briefs = (): string[] =>
  [true, false].map((direct) => reporterBrief(readReporterFacts(store.db, task.id, [], direct)));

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
