import { EvidenceKind, WorkstreamState } from '@10db/contracts';
import { getWorkstream, landingOf } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';

let engine: TestEngine;
afterEach(async () => {
  await engine.close();
});

const write = (path: string) => ({
  do: 'tool' as const,
  toolName: 'Write',
  input: { file_path: path, content: 'x' },
});
const commit = (opId: string, paths: string[]) => ({
  do: 'mcp' as const,
  tool: 'commit',
  args: { opId, paths, message: `Commit ${opId}` },
});
const turn = { do: 'turn_complete' as const };

describe('a lane landing record', () => {
  // Value: protects=a lane landing is credited only on the base its check ran on; fails_when=a landing
  // on a base that moved after its check reads verified; why_new=git landing (core); no_claim=a
  // commit made after the approving review, which the pure verdict table covers.
  it.each([
    { moved: false, verified: true, why: null, matches: true },
    { moved: true, verified: false, why: 'base_moved', matches: false },
  ])('records whether its check ran on the base it landed on (moved: $moved)', async (c) => {
    // The check itself moves the base, as another run's landing would while it ran.
    engine = await createTestEngine(
      { Alpha: [[write('src/api/a.txt'), commit('op-land-0001', ['src/api/a.txt']), turn]] },
      {
        gateCommand: c.moved
          ? 'git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m moved'
          : 'true',
      },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();

    expect(getWorkstream(engine.store.db, workstream.id).state).toBe(WorkstreamState.Done);
    const landing = landingOf(engine.store.db, workstream.id);
    expect(landing).toMatchObject({
      route: 'lane',
      matchesCheck: c.matches,
      checkGreen: true,
      verified: c.verified,
      unverifiedWhy: c.why,
    });
    expect(landing?.check?.head).toBe(landing?.workTip);
    expect(EvidenceKind.Landing).toBe('landing');
  });
});
