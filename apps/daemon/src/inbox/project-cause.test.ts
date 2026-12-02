import {
  createTestStore,
  findOpenByFoldKey,
  insertEvidence,
  insertTask,
  insertWorkstream,
  seedProject,
  type Store,
} from '@10db/db';
import {
  CARD_NO_PUSH,
  EvidenceKind,
  shouldNotifyOpened,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { closeEndedCauses } from './cause-sweep';
import { SymptomKind } from './cause-detail';
import {
  attachToProjectCause,
  closeCause,
  noteClaimWrites,
  ProjectCause,
  projectCauseKey,
  type ProjectSymptom,
} from './project-cause';

let close: () => void;
let store: Store;
let clock: ManualClock;
let projectId: ProjectId;
let run: WorkstreamId;
beforeEach(() => {
  clock = new ManualClock(new Date('2026-12-02T10:00:00.000Z'));
  ({ store, close } = createTestStore(() => clock.now()));
  const project = seedProject(store, { name: 'Ampsio' });
  projectId = project.id;
  const task = store.write((ctx) =>
    insertTask(ctx, projectId, {
      title: 'T',
      description: '',
      acceptanceCriteria: ['x'],
      areas: ['api'],
    }),
  ).value;
  run = store.write((ctx) =>
    insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
  ).value.id;
});
afterEach(() => {
  close();
});

const folderKey = (): string => projectCauseKey(ProjectCause.Folder, projectId);
const crashKey = (): string => projectCauseKey(ProjectCause.GateCrash, projectId);
const open = (key: string) => findOpenByFoldKey(store.db, projectId, key);

const hold = (id: string, line: string): ProjectSymptom => ({
  kind: SymptomKind.GateHold,
  foldKey: `gate-held:${id}`,
  line,
});
const ask = (id: string, reason: string): ProjectSymptom => ({
  kind: SymptomKind.WorkspaceProposal,
  foldKey: `workspace-ask:${id}`,
  line: reason,
});
const crash = (id: string): ProjectSymptom => ({
  kind: SymptomKind.GateCrash,
  foldKey: `gate-crash:${id}`,
  line: `"Task ${id}": server conn crashed?`,
});

function attach(symptom: ProjectSymptom, openIt = true) {
  return store.write((ctx) =>
    attachToProjectCause(ctx, projectId, symptom, {
      open: openIt,
      crashLabel: 'server conn crashed?',
    }),
  ).value;
}

function sweep(): number {
  return store.write((ctx) => closeEndedCauses(ctx)).value;
}

function gateRun(exitCode: number): void {
  store.write((ctx) =>
    insertEvidence(ctx, {
      workstreamId: run,
      kind: EvidenceKind.Gate,
      command: 'make check',
      exitCode,
      summary: 'gate',
      logPath: null,
      commitShas: [],
    }),
  );
}

describe('a broken shared folder or a crashing gate is one card per project', () => {
  it('opens the folder card with the hold that tripped it, and a second hold joins it', () => {
    expect(attach(hold('a', '"A" waits for "B"\'s files: a.ts'))).toBe('opened');
    expect(open(folderKey())?.title).toBe("Ampsio's shared folder is holding 1 task");

    expect(attach(hold('b', '"C" waits for fix task "Fix": b.ts'), false)).toBe('attached');
    const card = open(folderKey());
    expect(card?.title).toBe("Ampsio's shared folder is holding 2 tasks");
    expect(card?.body).toContain('"A" waits for "B"\'s files: a.ts');
    expect(card?.body).toContain('"C" waits for fix task "Fix": b.ts');
    expect(card?.recommendation).toBe('Open Settings › Workspace');
    expect(card?.options[0]?.label).toBe('Open Settings › Workspace');
  });

  it('opens on the third claim write within an hour, not the second', () => {
    const write = (n: number) =>
      store.write((ctx) =>
        noteClaimWrites(ctx, projectId, [
          { key: `claim-write:${String(n)}`, line: `f${String(n)}.ts` },
        ]),
      ).value;
    expect(write(1)).toBe(false);
    expect(write(2)).toBe(false);
    expect(open(folderKey())).toBeUndefined();
    expect(write(3)).toBe(true);
    expect(open(folderKey())?.body).toContain('f1.ts');
    expect(open(folderKey())?.body).toContain('f3.ts');
  });

  it('counts a workspace ask with its reason and keeps the card open past the quiet hour while it stands', () => {
    expect(attach(ask('p1', 'needs a pinned checkout to run the e2e'))).toBe('opened');
    const card = open(folderKey());
    expect(card?.body).toContain('needs a pinned checkout to run the e2e');
    expect(card?.title).toBe("Ampsio's shared folder is getting in the way");

    clock.advance(2 * 60 * 60_000);
    expect(sweep()).toBe(0);
    expect(open(folderKey())).toBeDefined();
  });

  it('closes after a quiet hour, and reopens unpushed within a day', () => {
    attach(hold('a', '"A" waits'));
    clock.advance(59 * 60_000);
    expect(sweep()).toBe(0);
    attach(hold('a', '"A" waits for more'), false);
    clock.advance(59 * 60_000);
    expect(sweep()).toBe(0);
    clock.advance(2 * 60_000);
    expect(sweep()).toBe(1);
    expect(open(folderKey())).toBeUndefined();

    attach(hold('b', '"B" waits'));
    const again = open(folderKey());
    expect(again?.detail?.[CARD_NO_PUSH]).toBe(true);
    expect(again && shouldNotifyOpened(again)).toBe(false);

    store.write((ctx) => {
      closeCause(ctx, projectId, folderKey(), 'the setting changed');
    });
    clock.advance(25 * 60 * 60_000);
    attach(hold('c', '"C" waits'));
    expect(open(folderKey())?.detail?.[CARD_NO_PUSH]).toBeUndefined();
  });

  it('opens the gate-crash card on the first crash line and closes it after two passing gates', () => {
    expect(attach(crash('1'))).toBe('opened');
    expect(attach(crash('2'), false)).toBe('attached');
    expect(open(crashKey())?.title).toBe(
      "Ampsio's gate keeps crashing: server conn crashed? (2 runs)",
    );
    expect(open(crashKey())?.options[0]?.label).toBe('Run Gate Again');

    clock.advance(60_000);
    gateRun(1);
    gateRun(0);
    expect(sweep()).toBe(0);
    clock.advance(60_000);
    gateRun(0);
    expect(sweep()).toBe(1);
    expect(open(crashKey())).toBeUndefined();
  });
});
