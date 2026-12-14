import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  HOOK_APPROVAL_DETAIL,
  HookApprovalChoice,
  HookApprovalDetail,
  Provider,
  type ProjectId,
} from '@10db/contracts';
import {
  createTestStore,
  listInbox,
  seedProject,
  setAppSetting,
  type Json,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { createEventBus, createStateStore } from '../events';
import { createInboxService, type InboxService } from '../inbox';
import { hookApprovals } from '../permissions';
import { projectHooksForSession } from './project-hooks-for-session';

const KEPT_OFF = 'kept off until it changes (Settings › Trust)';

let close: () => void;
let store: Store;
let inbox: InboxService;
let checkout: TempDir;
beforeEach(() => {
  ({ store, close } = createTestStore());
  inbox = createInboxService({
    state: createStateStore(store, createEventBus()),
    onParkedAnswer: () => undefined,
  });
  checkout = tempDir('project-hooks');
  mkdirSync(join(checkout.path, '.claude'));
});
afterEach(() => {
  close();
  checkout.cleanup();
});

const notify = { Stop: [{ hooks: [{ type: 'command', command: 'notify-done' }] }] };
const formatter = (command: string) => ({
  PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command }] }],
});

/** A sandboxed Claude session starting on the checkout, whose settings file declares `hooks`. */
function startSession(projectId: ProjectId, hooks: Record<string, unknown>) {
  writeFileSync(join(checkout.path, '.claude', 'settings.json'), JSON.stringify({ hooks }));
  return projectHooksForSession({
    db: store.db,
    inbox,
    projectId,
    checkout: checkout.path,
    harness: Provider.Claude,
  });
}

const openCards = (projectId: ProjectId) => listInbox(store.db, { states: ['OPEN'], projectId });
/** The answers each of the project's open cards offers. */
const choices = (projectId: ProjectId) =>
  openCards(projectId).map((card) => card.options.map((option) => option.label));
function answer(projectId: ProjectId, choice: HookApprovalChoice): void {
  for (const card of openCards(projectId)) inbox.answer(card.id, { choice });
}

it("tells the builder once of a repo hook that can't run in a sandboxed session, and again when it changes", () => {
  const guardedOnly = seedProject(store).id;
  const first = startSession(guardedOnly, formatter('npx prettier --write .'));
  expect(first.hooks).toBeNull();
  expect(first.leftOut.map((item) => item.why)).toEqual(["10db's guard owns PostToolUse"]);
  // Nothing to approve, so the card offers no Allow.
  expect(choices(guardedOnly)).toEqual([[HookApprovalChoice.Acknowledge]]);

  answer(guardedOnly, HookApprovalChoice.Acknowledge);
  const told = startSession(guardedOnly, formatter('npx prettier --write .'));
  expect(told.leftOut).toHaveLength(1);
  expect(choices(guardedOnly)).toEqual([]);

  startSession(guardedOnly, formatter('npx prettier --write src'));
  expect(choices(guardedOnly)).toEqual([[HookApprovalChoice.Acknowledge]]);

  // A card that asks about a hook lists the one that can't run too, so approving tells the builder of both.
  const both = seedProject(store).id;
  startSession(both, { ...notify, ...formatter('npx prettier --write .') });
  expect(choices(both)).toEqual([
    [
      HookApprovalChoice.AllowAll,
      HookApprovalChoice.AllowSelected,
      HookApprovalChoice.NotNow,
      HookApprovalChoice.KeepOff,
    ],
  ]);
  answer(both, HookApprovalChoice.AllowAll);
  const approved = startSession(both, { ...notify, ...formatter('npx prettier --write .') });
  expect(approved.hooks).toEqual(notify);
  expect(choices(both)).toEqual([]);
});

/** Keeps off the open card's pending hooks whose shown text contains `command`. */
function keepOff(projectId: ProjectId, command: string): void {
  for (const card of openCards(projectId)) {
    const pending = HookApprovalDetail.parse(card.detail?.[HOOK_APPROVAL_DETAIL]).pending;
    inbox.answer(card.id, {
      choice: HookApprovalChoice.KeepOff,
      picks: pending.filter((review) => review.shown.includes(command)).map((r) => r.hash),
    });
  }
}

it('keeps a hook off until it changes, where Not Now asks again at the next session', () => {
  const project = seedProject(store).id;
  startSession(project, notify);
  answer(project, HookApprovalChoice.NotNow);
  startSession(project, notify);
  expect(choices(project)).toHaveLength(1);

  keepOff(project, 'notify-done');
  const kept = startSession(project, notify);
  expect(choices(project)).toEqual([]);
  expect(kept.hooks).toBeNull();
  expect(kept.leftOut.map((item) => item.why)).toEqual([KEPT_OFF]);
  expect([...hookApprovals(store.db, project).keys()]).toEqual([]);

  // An edited command, or the same one in another project, asks.
  const edited = { Stop: [{ hooks: [{ type: 'command', command: 'notify-done --loud' }] }] };
  startSession(project, edited);
  expect(choices(project)).toHaveLength(1);
  const other = seedProject(store).id;
  startSession(other, notify);
  expect(choices(other)).toHaveLength(1);

  // A hook the guard owns, listed on the same card, is still told of once.
  const mixed = seedProject(store).id;
  const both = { ...notify, ...formatter('npx prettier --write .') };
  startSession(mixed, both);
  keepOff(mixed, 'notify-done');
  startSession(mixed, both);
  expect(choices(mixed)).toEqual([[HookApprovalChoice.Acknowledge]]);
  answer(mixed, HookApprovalChoice.Acknowledge);
  startSession(mixed, both);
  expect(choices(mixed)).toEqual([]);
});

const setRefusals = (projectId: ProjectId, value: Json): void => {
  store.write((ctx) => {
    setAppSetting(ctx, `trust.hook-refusals.${projectId}`, value);
  });
};

it('never runs a hook both approved and kept off, and asks when the refusals are unreadable', () => {
  const project = seedProject(store).id;
  startSession(project, notify);
  answer(project, HookApprovalChoice.AllowAll);
  const [hash, approved] = [...hookApprovals(store.db, project)][0] ?? [];
  if (hash === undefined || approved === undefined) throw new Error('notify-done was not approved');
  // Only a hand-edited store holds both, since keeping a hook off never approves it; the refusal wins.
  setRefusals(project, { [hash]: approved });
  const kept = startSession(project, notify);
  expect(kept.hooks).toBeNull();
  expect(kept.leftOut.map((item) => item.why)).toEqual([KEPT_OFF]);
  expect(choices(project)).toEqual([]);

  const unreadable = seedProject(store).id;
  setRefusals(unreadable, 'not a record');
  const invalid: unknown[] = [];
  writeFileSync(join(checkout.path, '.claude', 'settings.json'), JSON.stringify({ hooks: notify }));
  projectHooksForSession({
    db: store.db,
    inbox,
    projectId: unreadable,
    checkout: checkout.path,
    harness: Provider.Claude,
    onInvalid: (stored) => invalid.push(stored),
  });
  expect(choices(unreadable)).toHaveLength(1);
  expect(invalid).toEqual(['not a record']);
});
