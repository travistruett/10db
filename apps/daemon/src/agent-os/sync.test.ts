import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AGENT_OS_DETAIL,
  AgentOsDetail,
  AgentOsState,
  ConflictError,
  InboxState,
  KnowledgeScope,
  type AgentOsPrinciple,
} from '@10db/contracts';
import { createTestStore, currentPrincipleFor, listInbox, seedProject, type Store } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore } from '../events';
import { createInboxService } from '../inbox';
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

// One principle a line, `key|words`: the file's real layout is the parser's own business.
const parse = (text: string): AgentOsPrinciple[] =>
  text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [topicKey = '', statement = ''] = line.split('|');
      return { topicKey, title: topicKey, statement };
    });

function setup() {
  seedProject(store);
  const state = createStateStore(store, createEventBus());
  const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
  const sync = createAgentOsSync({
    state,
    clock: new ManualClock(new Date()),
    logger: silentLogger,
    builderHome: home,
    parse,
  });
  const folder = join(home, 'Projects', 'agent-os');
  const write = (...lines: string[]) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'principles.md'), lines.join('\n'));
  };
  const open = () => listInbox(store.db, { states: [InboxState.Open] });
  const rows = () => AgentOsDetail.parse(open()[0]?.detail?.[AGENT_OS_DETAIL]).rows;
  const recorded = (key: string) =>
    currentPrincipleFor(store.db, key, { scope: KnowledgeScope.You })?.statement;
  return { sync, inbox, folder, write, open, rows, recorded };
}

describe('agent-os and Knowledge', () => {
  it('lists what differs on one card and takes only the words the card showed', () => {
    const { sync, write, open, rows, recorded } = setup();
    write('rules.ship|Ship it with a check.');
    sync.check();
    sync.apply({ topicKey: 'rules.ship', statement: 'Ship it with a check.' });
    expect(open()).toEqual([]);

    write('rules.ship|Ship it  with a **hook**.', 'work.clean|Remove what you made.');
    sync.check();
    expect(open()).toHaveLength(1);
    expect(rows()).toEqual([
      {
        topicKey: 'rules.ship',
        title: 'rules.ship',
        statement: 'Ship it with a hook.',
        recorded: 'Ship it with a check.',
      },
      {
        topicKey: 'work.clean',
        title: 'work.clean',
        statement: 'Remove what you made.',
        recorded: null,
      },
    ]);

    write('rules.ship|Ship it with a cap.', 'work.clean|Remove what you made.');
    expect(() => {
      sync.apply({ topicKey: 'rules.ship', statement: 'Ship it with a hook.' });
    }).toThrow(ConflictError);
    expect(recorded('rules.ship')).toBe('Ship it with a check.');

    sync.apply({ topicKey: 'rules.ship', statement: 'Ship it with a cap.' });
    sync.apply({ topicKey: 'work.clean', statement: 'Remove what you made.' });
    expect(recorded('rules.ship')).toBe('Ship it with a cap.');
    expect(recorded('work.clean')).toBe('Remove what you made.');
    expect(open()).toEqual([]);
  });

  it('stays dismissed until something new differs, and says nothing without the folder', () => {
    const { sync, inbox, folder, write, open, rows } = setup();
    sync.check();
    expect(open()).toEqual([]);
    expect(sync.status()).toEqual({ folder, state: AgentOsState.NotFound, principles: 0 });

    write('a.one|One.');
    sync.check();
    const card = open()[0];
    if (card === undefined) throw new Error('no card was raised');
    inbox.answer(card.id, { choice: 'dismissed' });
    sync.check();
    expect(open()).toEqual([]);

    write('a.one|One.', 'a.two|Two.');
    sync.check();
    expect(rows().map((row) => row.topicKey)).toEqual(['a.one', 'a.two']);

    rmSync(folder, { recursive: true });
    sync.check();
    expect(open()).toEqual([]);
  });
});
