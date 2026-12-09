import {
  ConversationOwnerKind,
  FindingState,
  ResearchRunState,
  type ConversationId,
  type FileReportInput,
  type ProjectDto,
} from '@10db/contracts';
import {
  conversationOf,
  createTestStore,
  listResearchFindings,
  seedProject,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { silentLogger } from '../log';
import { createRadarRuns, type RadarRuns } from './runs';

// A run settles once: a filed report stores its findings, a turn that ends without one fails the run.

let store: Store;
let closeStore: () => void;
let state: StateStore;
let runs: RadarRuns;
let project: ProjectDto;
let flags: { title: string }[];
let notices: { line: string }[];

let clock: ManualClock;
let retired: ConversationId[];

beforeEach(() => {
  clock = new ManualClock();
  retired = [];
  ({ store, close: closeStore } = createTestStore(() => clock.now()));
  state = createStateStore(store, createEventBus());
  project = seedProject(store);
  flags = [];
  notices = [];
  runs = createRadarRuns({
    state,
    clock,
    log: silentLogger,
    engine: {
      queued: () => undefined,
      unretire: () => undefined,
      retire: (id) => {
        retired.push(id);
        return Promise.resolve();
      },
      stop: () => Promise.resolve(),
    },
    inbox: {
      flag: (input) => {
        flags.push({ title: input.title });
      },
      notice: (input) => {
        notices.push({ line: input.line });
      },
    },
  });
});

afterEach(() => {
  runs.stop();
  closeStore();
});

const conversationOfRun = (runId: string): ConversationId => {
  const conv = conversationOf(state.db, { kind: ConversationOwnerKind.Radar, id: runId });
  if (conv === null) throw new Error('no conversation');
  return conv.id;
};

const reportOf = (): FileReportInput => ({
  name: 'Tool search on one lane',
  brief: 'One thing to try.',
  findings: [
    {
      verdict: 'try',
      title: 'Cache the index',
      lenses: ['speed'],
      size: 'small',
      confidence: 'medium',
      whatChanged: 'A new cache API.',
      whereItTouches: 'src/api',
      ifYouDo: 'Faster.',
      ifYouDont: 'Same.',
      nextStep: 'Try it.',
      evidencePaths: ['src/api/index.ts'],
      projectId: project.id,
      sources: [{ url: 'https://example.com/a', title: 'A post', kind: 'lead' }],
    },
  ],
  claims: [{ claim: 'It caches', url: 'https://example.com/a' }],
  setAside: [],
});

describe('a Radar run', () => {
  it('stores a filed report and its findings, and refuses a second report', () => {
    const started = runs.start({ text: 'Is caching worth it?', projects: { ids: [project.id] } });
    const conversationId = conversationOfRun(started.id);
    expect(runs.fileReport(conversationId, reportOf())).toEqual({ filed: true, findings: 1 });
    const run = runs.run(started.id);
    expect(run.state).toBe(ResearchRunState.Filed);
    expect(run.brief).toBe('One thing to try.');
    expect(run.tally.try).toBe(1);
    expect(listResearchFindings(state.db, started.id).map((f) => f.state)).toEqual([
      FindingState.Open,
    ]);
    expect(() => runs.fileReport(conversationId, reportOf())).toThrow(/already ended/);
    // The filing call is inside the turn whose result carries the session's usage: retired once it ends.
    clock.advance(0);
    expect(retired).toEqual([]);
    const conv = conversationOf(state.db, { kind: ConversationOwnerKind.Radar, id: started.id });
    if (conv === null) throw new Error('no conversation');
    runs.turnEnded(conv, { how: 'complete', starters: [] });
    clock.advance(0);
    expect(retired).toEqual([conversationId]);
    expect(runs.run(started.id).state).toBe(ResearchRunState.Filed);
  });

  it('fails a run whose turn ends without a report', () => {
    const started = runs.start({ text: 'Anything new?', projects: { ids: [project.id] } });
    const conv = conversationOf(state.db, { kind: ConversationOwnerKind.Radar, id: started.id });
    if (conv === null) throw new Error('no conversation');
    runs.turnEnded(conv, { how: 'complete', starters: [] });
    const run = runs.run(started.id);
    expect(run.state).toBe(ResearchRunState.Failed);
    expect(run.error).toBe('The run ended without filing a report');
    expect(flags).toHaveLength(0);
    expect(notices[0]?.line).toBe('Radar run failed: The run ended without filing a report');
  });
});
