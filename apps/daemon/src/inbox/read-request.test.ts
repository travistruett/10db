import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  mintId,
  PermissionChoice,
  Provider,
  WorkstreamState,
  type ProjectDto,
  type WorkstreamId,
} from '@10db/contracts';
import { createTestStore, listInbox, listPermissionRules, transitionWorkstream } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { resolveFinishedReadCards } from '../delivery';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { protectedReads, SYSTEM_DOC_ROOTS, type FileAccessContext } from '../sandbox';
import { createInboxService, createReadRequest, type InboxService } from './index';

let close: () => void;
let state: StateStore;
let inbox: InboxService;
let base: ReturnType<typeof createTestStore>['store'];
let root: string;
let home: string;
let checkout: string;
let fileAccess: FileAccessContext;

beforeEach(() => {
  const test = createTestStore();
  base = test.store;
  close = test.close;
  state = createStateStore(test.store, createEventBus());
  inbox = createInboxService({ state, onParkedAnswer: () => undefined });
  root = realpathSync(mkdtempSync(join(tmpdir(), '10db-read-request-')));
  home = join(root, 'home');
  checkout = join(root, 'worktrees', 'repo');
  const codexHome = join(home, '.codex');
  for (const dir of [
    checkout,
    join(root, 'worktrees', 'other'),
    codexHome,
    join(home, 'notes', 'amp-140'),
  ])
    mkdirSync(dir, { recursive: true });
  writeFileSync(join(checkout, '.env'), 'TOKEN=x\n');
  fileAccess = {
    checkout,
    home,
    protectedReads: protectedReads({
      home,
      dataDir: join(home, '.10db'),
      configDirs: [codexHome],
    }),
    secretFiles: [join(checkout, '.env')],
    readList: [],
    systemDocRoots: SYSTEM_DOC_ROOTS,
    configDir: codexHome,
    providerSessionId: null,
    sandboxTemp: { roots: [join(root, 't')], own: join(root, 't', '10db-own') },
    worktreeRoot: join(root, 'worktrees'),
  };
});
afterEach(() => {
  close();
  rmSync(root, { recursive: true, force: true });
});

function requestFor(project?: ProjectDto, access: FileAccessContext = fileAccess) {
  const ws = seedWorkstream(base, project === undefined ? {} : { project });
  const request = createReadRequest(
    { state, inbox },
    {
      projectId: ws.project.id,
      workstreamId: ws.workstream.id,
      sessionId: mintId('Session'),
      fileAccess: access,
      signal: new AbortController().signal,
      agent: Provider.Codex,
    },
  );
  return { ws, request };
}

const openCards = () => listInbox(state.db, { states: ['OPEN'] });

describe('a session asks to read a folder outside its copy', () => {
  // Value: protects=a Read card closes once every run that asked is finished, and stays for one that can be retried
  // with the answer or a task held until it is answered; fails_when=a finished task's request stays in the Inbox, or
  // it closes under a run or a held task that still needs it; why_new=escaped: requests outlived their tasks by days,
  // and a held prerequisite would start without its folder (permissions); no_claim=when the daemon asks
  it('closes its card once the runs that asked are finished, never while one could use the answer', () => {
    const first = requestFor();
    const second = requestFor(first.ws.project);
    for (const { request } of [first, second])
      request({ path: '~/notes/amp-140', why: 'the spec' });
    const end = (id: WorkstreamId, to: WorkstreamState): void => {
      state.write((ctx) => {
        for (const step of [WorkstreamState.Starting, WorkstreamState.Verifying, to] as const)
          transitionWorkstream(ctx, id, { to: step, fence: null });
      });
    };
    const close = (held = false) => resolveFinishedReadCards(state.db, inbox, () => held);

    end(first.ws.workstream.id, WorkstreamState.Done);
    expect(close()).toBe(0);
    end(second.ws.workstream.id, WorkstreamState.Failed);
    expect(close()).toBe(0);
    state.write((ctx) =>
      transitionWorkstream(ctx, second.ws.workstream.id, {
        to: WorkstreamState.Queued,
        fence: null,
      }),
    );
    end(second.ws.workstream.id, WorkstreamState.Done);
    expect(close(true)).toBe(0);
    expect(openCards()).toHaveLength(1);
    expect(close()).toBe(1);
    expect(openCards()).toEqual([]);
  });

  it('raises one Read card whose Allow for project stores the project Read rule a later session reads', () => {
    const folder = join(home, 'notes', 'amp-140');
    const first = requestFor();
    const second = requestFor(first.ws.project);

    // Neither call waits on the card: each answers at once.
    expect(first.request({ path: '~/notes/amp-140', why: 'the AMP-140 spec' })).toMatch(
      /asked the builder/,
    );
    expect(second.request({ path: `${folder}/`, why: 'the playbook' })).toMatch(
      /asked the builder/,
    );

    const cards = openCards();
    expect(cards).toHaveLength(1);
    const [card] = cards;
    if (card === undefined) throw new Error('no card');
    expect(card.kind).toBe('permission');
    expect(card.title).toBe('Let tasks read notes/amp-140?');
    // The body is the whole path the builder allows, drawn above the answers; the agent's reason is a row of its own.
    expect(card.body).toBe(folder);
    expect(card.detail?.['card_reason_why']).toContain('the AMP-140 spec');
    expect(card.detail).toMatchObject({ toolName: 'Read', summary: folder });
    expect(card.options.map((o) => o.label)).toEqual([
      PermissionChoice.AllowProject,
      PermissionChoice.Deny,
    ]);

    inbox.answer(card.id, { choice: PermissionChoice.AllowProject });
    expect(
      listPermissionRules(state.db, first.ws.project.id, null).map((r) => ({
        toolName: r.toolName,
        pattern: r.pattern,
        workstreamId: r.workstreamId,
      })),
    ).toEqual([{ toolName: 'Read', pattern: folder, workstreamId: null }]);

    // A session that started before the answer is told a later one reads it, and asks nothing.
    expect(first.request({ path: folder, why: 'again' })).toMatch(/later session/);
    // A later session's sandbox opens the stored path, so it reads it with no card.
    const later = requestFor(first.ws.project, { ...fileAccess, readList: [folder] });
    expect(later.request({ path: folder, why: 'again' })).toMatch(/already readable/);
    expect(openCards()).toEqual([]);
  });

  it('asks about a folder once: a file under it joins its card, and allowing it closes a file card raised first', () => {
    const folder = join(home, 'notes', 'amp-140');
    writeFileSync(join(folder, 'spec.md'), '');
    writeFileSync(join(folder, 'plan.md'), '');
    const { ws, request } = requestFor();

    request({ path: join(folder, 'spec.md'), why: 'the spec' });
    request({ path: folder, why: 'the folder' });
    expect(openCards()).toHaveLength(2);
    request({ path: join(folder, 'plan.md'), why: 'the plan' });
    expect(openCards()).toHaveLength(2);

    const folderCard = openCards().find((card) => card.detail?.['summary'] === folder);
    if (folderCard === undefined) throw new Error('no folder card');
    inbox.answer(folderCard.id, { choice: PermissionChoice.AllowProject });

    expect(openCards()).toEqual([]);
    expect(
      listInbox(state.db, { states: ['RESOLVED'] }).map((card) => card.answer?.answerer),
    ).toEqual(expect.arrayContaining(['rule']));
    expect(listPermissionRules(state.db, ws.project.id, null).map((r) => r.pattern)).toEqual([
      folder,
    ]);
  });

  it.each<[string, (f: FileAccessContext) => string, RegExp]>([
    ["a checkout's .env", (f) => join(f.checkout, '.env'), /protected/],
    ["an account's config dir", (f) => join(f.home, '.codex'), /protected/],
    ["another session's copy", (f) => join(f.worktreeRoot ?? '', 'other'), /worktrees folder/],
    ['a folder that holds a protected path', (f) => f.home, /protected/],
    ['a relative path', () => 'notes', /absolute/],
    ['a path that does not exist', (f) => join(f.home, 'missing'), /does not exist/],
  ])('refuses %s with no card', (_name, pathOf, said) => {
    const { request } = requestFor();
    expect(request({ path: pathOf(fileAccess), why: 'needed' })).toMatch(said);
    expect(listInbox(state.db, {})).toEqual([]);
  });
});
