import {
  AcceptanceVerdict,
  CriterionStanding,
  EvidenceDto,
  EvidenceKind,
  StepRole,
  TaskStatus,
  Verdict,
  WorkstreamStep,
  mintId,
  type AcceptanceCriterionResult,
  type AcceptanceDetail,
} from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { chainVerified, isVerified, type ChainTask } from './verified';

const LANE = 'The API answers 404 for an unknown id';
const OTHER = 'The list shows newest first';
const HANDS = 'The phone app says Tailscale is off on your phone instead of loading forever';
const AT = '2026-12-01T10:00:00.000Z';

const step = (role: StepRole, verdict: Verdict | null): WorkstreamStep =>
  WorkstreamStep.parse({
    role,
    personaId: null,
    personaName: 'Someone',
    tools: role === StepRole.Implement ? 'edit' : 'read_only',
    profileId: null,
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    need: 50,
    reason: 'test',
    overBudget: false,
    pinned: false,
    status: 'done',
    attempts: 0,
    startedAt: null,
    sessionFloor: 0,
    result:
      verdict === null
        ? null
        : { summary: 'read it', verdict, sessionId: mintId('Session'), at: AT },
  });

const base = { workstreamId: mintId('Workstream'), summary: '', logPath: null, commitShas: [] };
const gate = (exitCode: number): EvidenceDto =>
  EvidenceDto.parse({
    ...base,
    id: mintId('Evidence'),
    createdAt: AT,
    kind: EvidenceKind.Gate,
    detail: null,
    command: 'make gate',
    exitCode,
  });
const acceptance = (
  criteria: AcceptanceCriterionResult[],
  over: Partial<AcceptanceDetail> = {},
): EvidenceDto =>
  EvidenceDto.parse({
    ...base,
    id: mintId('Evidence'),
    createdAt: AT,
    kind: EvidenceKind.Acceptance,
    detail: {
      criteria,
      unasked: null,
      sentBack: false,
      reviewFollows: true,
      tryIt: false,
      ...over,
    },
    command: null,
    exitCode: null,
  });

const result = (
  criterion: string,
  verdict: AcceptanceVerdict,
  standing?: CriterionStanding,
): AcceptanceCriterionResult =>
  standing === undefined
    ? { criterion, verdict, note: 'n' }
    : { criterion, verdict, note: 'n', standing };

const approved = [step(StepRole.Implement, null), step(StepRole.Review, Verdict.Approve)];
const read = (
  criteria: string[],
  evidence: EvidenceDto[],
  over: { accepted?: string[]; steps?: WorkstreamStep[] } = {},
): boolean =>
  isVerified({
    criteria,
    accepted: new Set(over.accepted ?? []),
    steps: over.steps ?? approved,
    evidence,
  });

const landed = (over: Partial<ChainTask> = {}): ChainTask => ({
  status: TaskStatus.Done,
  landedAt: '2026-12-01T10:00:00.000Z',
  verified: true,
  id: 'T',
  carriers: [],
  ...over,
});

describe('verified', () => {
  it('reads a run and an issue as verified only on a full read', () => {
    const met = acceptance([result(LANE, AcceptanceVerdict.Met)]);
    const rows: [string, boolean, boolean][] = [
      ['all met', read([LANE], [gate(0), met]), true],
      ['no acceptance row with a provable criterion', read([LANE], [gate(0)]), false],
      ['only hands-only criteria and no row', read([HANDS], [gate(0)]), true],
      [
        'newest row a send-back',
        read(
          [LANE],
          [met, acceptance([result(LANE, AcceptanceVerdict.NotMet)], { sentBack: true })],
        ),
        false,
      ],
      [
        'one criterion unread',
        read(
          [LANE, OTHER],
          [
            acceptance([
              result(LANE, AcceptanceVerdict.Met),
              result(OTHER, AcceptanceVerdict.Unread),
            ]),
          ],
        ),
        false,
      ],
      [
        'a product call open',
        read(
          [LANE],
          [acceptance([result(LANE, AcceptanceVerdict.Unclear, CriterionStanding.ProductCall)])],
        ),
        false,
      ],
      [
        'the same product call accepted',
        read(
          [LANE],
          [acceptance([result(LANE, AcceptanceVerdict.Unclear, CriterionStanding.ProductCall)])],
          { accepted: [LANE] },
        ),
        true,
      ],
      [
        'an unprovable standing',
        read(
          [LANE],
          [acceptance([result(LANE, AcceptanceVerdict.Unclear, CriterionStanding.Unprovable)])],
        ),
        true,
      ],
      [
        'unclear, a Review followed and approved',
        read([LANE], [acceptance([result(LANE, AcceptanceVerdict.Unclear)])]),
        true,
      ],
      [
        'unclear, no Review followed',
        read(
          [LANE],
          [acceptance([result(LANE, AcceptanceVerdict.Unclear)], { reviewFollows: false })],
          {
            steps: [step(StepRole.Implement, null)],
          },
        ),
        false,
      ],
      [
        'a Review whose last verdict is Reject',
        read([LANE], [met], {
          steps: [step(StepRole.Implement, null), step(StepRole.Review, Verdict.Reject)],
        }),
        false,
      ],
      ['a failed newest gate', read([LANE], [gate(0), met, gate(1)]), false],
      [
        'a criterion the row never named',
        read([LANE, OTHER], [acceptance([result(LANE, AcceptanceVerdict.Met)])]),
        false,
      ],
      ['one verified task', chainVerified([landed()]), true],
      [
        'an unverified landed task followed by a verified one',
        chainVerified([landed({ id: 'R', verified: false, carriers: ['T'] }), landed()]),
        true,
      ],
      [
        'an unverified one whose follow-up is cancelled',
        chainVerified([
          landed({ id: 'R', verified: false, carriers: ['F'] }),
          landed({ id: 'F', status: TaskStatus.Cancelled, landedAt: null, verified: false }),
          landed(),
        ]),
        false,
      ],
      [
        'an unverified one followed only by an unrelated verified follow-up',
        chainVerified([landed({ id: 'R', verified: false }), landed()]),
        false,
      ],
      [
        'an open follow-up',
        chainVerified([
          landed(),
          landed({ status: TaskStatus.Open, landedAt: null, verified: false }),
        ]),
        false,
      ],
      ['nothing landed', chainVerified([landed({ landedAt: null, verified: false })]), false],
      [
        'the newest landing unverified',
        chainVerified([
          landed({ landedAt: '2026-12-01T09:00:00.000Z' }),
          landed({ id: 'R', verified: false, carriers: ['T'] }),
        ]),
        false,
      ],
    ];
    expect(rows.map(([name, got]) => [name, got])).toEqual(
      rows.map(([name, , want]) => [name, want]),
    );
  });
});
