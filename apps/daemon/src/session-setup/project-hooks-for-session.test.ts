import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HookApprovalChoice, Provider, type ProjectId } from '@10db/contracts';
import { createTestStore, listInbox, seedProject, type Store } from '@10db/db';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { createEventBus, createStateStore } from '../events';
import { createInboxService, type InboxService } from '../inbox';
import { projectHooksForSession } from './project-hooks-for-session';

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
    [HookApprovalChoice.AllowAll, HookApprovalChoice.AllowSelected, HookApprovalChoice.NotNow],
  ]);
  answer(both, HookApprovalChoice.AllowAll);
  const approved = startSession(both, { ...notify, ...formatter('npx prettier --write .') });
  expect(approved.hooks).toEqual(notify);
  expect(choices(both)).toEqual([]);
});
