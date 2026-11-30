import { createTestStore, seedProject } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { createEventBus, createStateStore } from '../events';
import { readEvalManifest, writeEvalManifest } from './manifest-store';

let closeStore = (): void => undefined;
afterEach(() => {
  closeStore();
});

it('a stored manifest with a suite keyed `sweeps` loads its other suites', () => {
  const { store, close } = createTestStore();
  closeStore = close;
  const project = seedProject(store, { name: 'p', repoPath: '/nowhere' });
  const suite = (key: string) => ({ key, definitionPaths: [], coveredPaths: ['src/**'] });
  // Stored before `sweeps` became a route name, so the key no longer parses.
  const state = createStateStore(store, createEventBus());
  state.write((ctx) => {
    writeEvalManifest(ctx, project.id, {
      manifest: { suites: [suite('sweeps'), suite('chat')], gaps: [], callPatterns: [] },
      source: 'agent',
      commit: null,
      assessedAt: '2026-11-01T00:00:00.000Z',
    });
  });
  expect(readEvalManifest(state.db, project.id)?.manifest.suites.map((s) => s.key)).toEqual([
    'chat',
  ]);
});
