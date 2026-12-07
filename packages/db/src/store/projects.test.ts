import { AccountKind, InvalidError, Provider, projectHarness } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getAccountRow } from './accounts';
import { insertProject, patchProject } from './projects';
import type { Store } from './store';
import { createTestStore, seedAccount } from './test-support';

let store: Store;
let close: () => void;

beforeEach(() => {
  ({ store, close } = createTestStore());
});
afterEach(() => {
  close();
});

const TERMS = "Anthropic's terms allow a Claude plan's login only in Claude Code.";

describe('a project binds an account and a harness', () => {
  it('never stores a pair the table refuses, and reads back the pair it stores', () => {
    const plan = seedAccount(store, {
      kind: AccountKind.ClaudeSubscription,
      label: 'Plan',
      settings: {},
    });
    const repoPath = '/tmp/harness-pairs';
    const base = {
      name: 'pairs',
      repoPath,
      accountId: plan.id,
      workspaceMode: 'shared' as const,
      areas: [{ name: 'all', globs: ['**'] }],
    };

    expect(() =>
      store.write((ctx) => insertProject(ctx, { ...base, harness: Provider.Codex })),
    ).toThrow(new InvalidError(TERMS));

    const other = seedAccount(store, {
      kind: AccountKind.CodexSignin,
      label: 'ChatGPT',
      settings: {},
    });
    expect(() =>
      store.write((ctx) =>
        insertProject(ctx, {
          ...base,
          accountId: other.id,
          fallbackAccountId: plan.id,
          fallbackHarness: Provider.Codex,
        }),
      ),
    ).toThrow(new InvalidError(TERMS));

    const project = store.write((ctx) =>
      insertProject(ctx, { ...base, harness: Provider.Claude }),
    ).value;
    expect(project.harnesses).toEqual({ [plan.id]: Provider.Claude });
    const row = getAccountRow(store.db, plan.id);
    expect(projectHarness(project, row)).toBe(Provider.Claude);

    // A patch is refused the same way and leaves the stored map alone.
    expect(() =>
      store.write((ctx) =>
        patchProject(ctx, project.id, { accountId: plan.id, harness: Provider.Codex }),
      ),
    ).toThrow(new InvalidError(TERMS));
  });
});
