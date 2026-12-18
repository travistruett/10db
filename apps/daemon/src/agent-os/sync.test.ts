import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AgentOsState,
  ConflictError,
  EventType,
  InboxState,
  KnowledgeScope,
} from '@10db/contracts';
import {
  createTestStore,
  currentPrincipleFor,
  listEventsAfter,
  listInbox,
  seedProject,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore } from '../events';
import { silentLogger } from '../log';
import { createAgentOsSync } from './sync';

let close: () => void;
let store: Store;
let home: string;
beforeEach(() => {
  ({ store, close } = createTestStore(() => new Date()));
  home = mkdtempSync(join(tmpdir(), 'agent-os-'));
});
afterEach(() => {
  close();
  rmSync(home, { recursive: true, force: true });
});

/** A `principles.md` of one principle for each `[key, words]`, its opening sentence in bold. */
const principles = (...entries: [key: string, words: string][]): string =>
  entries
    .map(([key, words], n) => `${String(n + 1)}. **${words}** *Knowledge:* \`${key}\`.`)
    .join('\n');

function setup() {
  seedProject(store);
  const state = createStateStore(store, createEventBus());
  const sync = createAgentOsSync({
    state,
    clock: new ManualClock(new Date()),
    logger: silentLogger,
    builderHome: home,
  });
  const folder = join(home, 'Projects', 'agent-os');
  const write = (...entries: [key: string, words: string][]) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'principles.md'), principles(...entries));
  };
  const cards = () => listInbox(store.db, { states: [InboxState.Open] });
  const notices = () =>
    listEventsAfter(store.db, 0, 10_000)
      .filter((e) => e.type === EventType.NoticePosted)
      .map((e) => e.data as { line: string; body?: string });
  const recorded = (key: string) =>
    currentPrincipleFor(store.db, key, { scope: KnowledgeScope.You })?.statement;
  return { sync, folder, write, cards, notices, recorded };
}

describe('agent-os and Knowledge', () => {
  it('tells where they differ in Activity, once, raising no card, and takes only the words it told', () => {
    const { sync, write, cards, notices, recorded } = setup();
    write(['rules.ship', 'Ship it with a check.']);
    sync.check();
    expect(notices()).toHaveLength(1);
    sync.apply({ topicKey: 'rules.ship', statement: 'Ship it with a check.' });
    sync.check();
    expect(notices()).toHaveLength(1);

    write(['rules.ship', 'Ship it  with a hook.'], ['work.clean', 'Remove what you made.']);
    sync.check();
    sync.check();
    expect(notices().map((n) => n.line)).toEqual([
      'agent-os and Knowledge differ on 1 principle',
      'agent-os and Knowledge differ on 2 principles',
    ]);
    expect(notices()[1]?.body).toContain('10db: Ship it with a check.');
    expect(notices()[1]?.body).toContain('10db: no record');
    expect(cards()).toEqual([]);

    write(['rules.ship', 'Ship it with a cap.'], ['work.clean', 'Remove what you made.']);
    expect(() => {
      sync.apply({ topicKey: 'rules.ship', statement: 'Ship it with a hook.' });
    }).toThrow(ConflictError);
    expect(recorded('rules.ship')).toBe('Ship it with a check.');

    sync.apply({ topicKey: 'rules.ship', statement: 'Ship it with a cap.' });
    sync.apply({ topicKey: 'work.clean', statement: 'Remove what you made.' });
    expect(recorded('rules.ship')).toBe('Ship it with a cap.');
    expect(recorded('work.clean')).toBe('Remove what you made.');
  });

  it('tells again only when something new differs, and says nothing without the folder', () => {
    const { sync, folder, write, notices } = setup();
    sync.check();
    expect(notices()).toEqual([]);
    expect(sync.status()).toEqual({ folder, state: AgentOsState.NotFound, principles: 0 });

    write(['a.one', 'One.']);
    sync.check();
    sync.check();
    expect(notices()).toHaveLength(1);

    write(['a.one', 'One.'], ['a.two', 'Two.']);
    sync.check();
    expect(notices()).toHaveLength(2);

    rmSync(folder, { recursive: true });
    sync.check();
    expect(notices()).toHaveLength(2);
  });
});
