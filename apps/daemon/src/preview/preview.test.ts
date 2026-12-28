import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestStore, patchProject, seedProject } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir, waitFor, type TempDir } from '../../test/fixtures';
import { createEventBus, createStateStore } from '../events';
import { silentLogger } from '../log';
import { createGateRunner } from '../verify';
import { startPreview, type Preview } from './preview';

let dir: TempDir;
let preview: Preview | null = null;
let close: (() => void) | null = null;

afterEach(async () => {
  await preview?.stop();
  close?.();
  dir.cleanup();
});

describe('a held preview', () => {
  it('starts again on the port the project’s app address is changed to', async () => {
    dir = tempDir('preview');
    const store = createTestStore();
    close = store.close;
    const bus = createEventBus();
    const state = createStateStore(store.store, bus);
    const project = seedProject(store.store, { name: 'p', repoPath: dir.path });
    const at = (appUrl: string): void => {
      state.write((w) => {
        patchProject(w, project.id, { appUrl });
      });
    };
    state.write((w) => {
      patchProject(w, project.id, {
        sandboxLoopback: true,
        previewCommand: 'echo "$PORT" >> ports; exec sleep 30',
      });
    });
    const ports = (): string[] => {
      try {
        return readFileSync(join(dir.path, 'ports'), 'utf8').split('\n').filter(Boolean);
      } catch {
        return [];
      }
    };
    preview = startPreview({
      state,
      bus,
      gate: createGateRunner({ sandbox: null, logger: silentLogger }),
      dataDir: dir.path,
      sessionEnv: () => ({ PATH: '/usr/bin:/bin' }),
      rules: () => [],
      checkouts: () => [],
      logger: silentLogger,
      answers: () => Promise.resolve(false),
      timing: { holdAnswerWithinMs: 50 },
    });

    at('http://127.0.0.1:41731');
    await preview.hold(project.id);
    await waitFor(() => ports().length === 1);

    at('http://127.0.0.1:41732');
    await preview.ensure(project.id);
    await waitFor(() => ports().length === 2);
    expect(ports()).toEqual(['41731', '41732']);
  });
});
