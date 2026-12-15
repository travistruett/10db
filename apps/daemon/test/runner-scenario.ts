import type { AccountId } from '@10db/contracts';
import {
  getWorkstream,
  listEventsAfter,
  listSkipsForWorkstream,
  patchProject,
  transitionWorkstream,
} from '@10db/db';
import { afterEach } from 'vitest';
import { createLauncher } from '../src/environment';
import type { TestEngine } from './engine';
import { createMemoryKeychain } from './fixtures';

/** A launcher whose project env is `base` less its billing switches. */
export const launcherOver = (base: Record<string, string>) => ({
  launcher: createLauncher({ base, clientApp: 'test', keychain: createMemoryKeychain() }),
});

export const write = (path: string, content = 'x') => ({
  do: 'tool' as const,
  toolName: 'Write',
  input: { file_path: path, content },
});
export const commit = (opId: string, paths: string[]) => ({
  do: 'mcp' as const,
  tool: 'commit',
  args: { opId, paths, message: `Commit ${opId}` },
});
export const turn = { do: 'turn_complete' as const };
export const curl = {
  do: 'tool' as const,
  toolName: 'Bash',
  input: { command: 'curl -s https://example.com' },
};
export const shell = (command: string) => ({
  do: 'tool' as const,
  toolName: 'Bash',
  input: { command },
});

/** Each suite owns its current engine, even when Vitest shares the module graph between files. */
export function runnerScenario(engine: () => TestEngine) {
  afterEach(async () => {
    await engine().close();
  });
  const ws = (id: Parameters<typeof getWorkstream>[1]) => getWorkstream(engine().store.db, id);
  /** What a run skipped, oldest first, by the fields the builder is shown. */
  const skipsOf = (id: Parameters<typeof getWorkstream>[1]) =>
    listSkipsForWorkstream(engine().store.db, id).map(({ toolName, summary, kind, source }) => ({
      toolName,
      summary,
      kind,
      source,
    }));
  /** Whether the run ever waited on the builder. */
  const everWaited = (id: Parameters<typeof getWorkstream>[1]) =>
    transitions(id).some((t) => t.endsWith('->WAITING_HUMAN'));
  const transitions = (id: Parameters<typeof getWorkstream>[1]) =>
    listEventsAfter(engine().store.db, 0, 1000)
      .filter((e) => e.type === 'workstream.changed' && e.entityId === id)
      .map((e) =>
        [e.data['from'], e.data['to']].map((s) => (typeof s === 'string' ? s : '?')).join('->'),
      );

  const moveTo = (accountId: AccountId) =>
    engine().state.write((ctx) => patchProject(ctx, engine().project.id, { accountId }));
  /** What the scheduler does once the new account isn't paused. */
  const requeue = (id: Parameters<typeof getWorkstream>[1]) =>
    engine().state.write((ctx) => transitionWorkstream(ctx, id, { to: 'QUEUED', fence: null }));

  return { ws, skipsOf, everWaited, transitions, moveTo, requeue };
}
