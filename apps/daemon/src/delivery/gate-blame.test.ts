import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { gateBlame, type GateBlame, type GateFacts, type GateFileFacts } from './gate-blame';
import { TIMEOUT_LINE } from './gate-infra-lines';

const owner = {
  taskId: mintId('Task'),
  workstreamId: mintId('Workstream'),
  title: 'Beta',
};
const crash = { id: 'database-connection', label: 'the database connection dropped' };

const file = (path: string, over: Partial<GateFileFacts> = {}): GateFileFacts => ({
  path,
  owner: null,
  writerPassed: false,
  ...over,
});

const facts = (over: Partial<GateFacts> = {}): GateFacts => ({
  scope: 'folder',
  timedOut: false,
  named: [],
  ownNamed: false,
  baseChanged: [],
  signature: 'lint',
  infra: null,
  infraSeenElsewhere: false,
  infraPeers: [],
  rerunUsed: false,
  fixBlocked: false,
  ...over,
});

describe('gateBlame', () => {
  it.each<[string, GateFacts, GateBlame['kind'], Record<string, unknown>?]>([
    [
      '1: a file the run changed is its own, even when another run can settle another file',
      facts({
        ownNamed: true,
        named: [file('a.py', { owner }), file('b.py', { owner })],
      }),
      'own',
    ],
    [
      '2: files a live run can settle are foreign',
      facts({ named: [file('a.py', { owner }), file('b.py', { owner })] }),
      'foreign',
      { paths: ['a.py', 'b.py'], owner },
    ],
    [
      '2: a foreign file wins over a passing writer',
      facts({ named: [file('a.py', { owner, writerPassed: true })] }),
      'foreign',
    ],
    [
      '3: files whose writer passed after writing them are the run’s own, at once',
      facts({ named: [file('a.py', { writerPassed: true })] }),
      'own',
    ],
    [
      '4: files nobody owns and no gate passed with are unowned, in the folder',
      facts({ named: [file('b.py'), file('a.py')], signature: 'E501' }),
      'unowned',
      { paths: ['a.py', 'b.py'], signature: 'E501' },
    ],
    [
      '4: an unreadable signature falls back to the files',
      facts({ named: [file('a.py')], signature: null }),
      'unowned',
      { signature: 'a.py' },
    ],
    [
      '4: unowned files whose fix task would wait on the run’s own claim are the run’s own',
      facts({ named: [file('a.py')], fixBlocked: true }),
      'own',
    ],
    [
      'a mix of an owned file and an unowned one is the run’s own',
      facts({ named: [file('a.py', { owner }), file('b.py')] }),
      'own',
    ],
    [
      '5: files the base changed are the base’s, in a copy',
      facts({ scope: 'copy', named: [file('a.py')], baseChanged: ['a.py', 'z.py'] }),
      'base',
    ],
    [
      '5: a copy’s file the base did not change is the run’s own, never unowned',
      facts({ scope: 'copy', named: [file('a.py')], baseChanged: ['z.py'] }),
      'own',
    ],
    [
      '6: a crash with no file reruns once',
      facts({ infra: crash }),
      'infra',
      { rerun: 'once', line: crash },
    ],
    [
      '6: a second crash another run shares reruns on a timer',
      facts({
        infra: crash,
        rerunUsed: true,
        infraSeenElsewhere: true,
        infraPeers: [owner.workstreamId],
      }),
      'infra',
      { rerun: 'timed', peers: [owner.workstreamId] },
    ],
    [
      '6: a second crash no other run hit is the run’s own',
      facts({ infra: crash, rerunUsed: true }),
      'own',
    ],
    [
      '6: a crash reruns once though its failing tests name files, the run’s own among them',
      facts({ infra: crash, ownNamed: true, named: [file('a.py', { owner })] }),
      'infra',
      { rerun: 'once' },
    ],
    [
      '6: a second crash that names a file the run changed is the run’s own',
      facts({ infra: crash, rerunUsed: true, ownNamed: true }),
      'own',
    ],
    [
      '7: a first timeout reruns once',
      facts({ timedOut: true }),
      'infra',
      { rerun: 'once', line: TIMEOUT_LINE },
    ],
    [
      '7: a run that times out twice, alone, is charged as its own',
      facts({ timedOut: true, rerunUsed: true, named: [file('a.py', { owner })] }),
      'own',
    ],
    [
      '7: a second timeout two runs share is infra on a timer',
      facts({ timedOut: true, rerunUsed: true, infraSeenElsewhere: true }),
      'infra',
      { rerun: 'timed', line: TIMEOUT_LINE },
    ],
    ['8: output that shows nothing is the run’s own', facts(), 'own'],
  ])('%s', (_case, given, kind, expected) => {
    const blame = gateBlame(given);
    expect(blame.kind).toBe(kind);
    if (expected !== undefined) expect(blame).toMatchObject(expected);
  });
});
