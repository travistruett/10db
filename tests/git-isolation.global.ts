import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    gitConfigRoot?: string;
  }
}

/** A shared worker can reuse a setup module after its first file's afterAll has run. */
export default function setup(project: TestProject): () => void {
  const cache = join(import.meta.dirname, '..', 'node_modules', '.cache', '10db-tests');
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, 'git-project-'));
  project.provide('gitConfigRoot', dir);
  return () => {
    rmSync(dir, { recursive: true, force: true });
  };
}
