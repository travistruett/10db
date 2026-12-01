import { expect, it } from 'vitest';
import { DirtyReporters } from './dirty-reporters';

it('keeps a view that is still dirty guarded when another view reports clean', () => {
  const reporters = new DirtyReporters();
  const refused = {};
  const saved = {};
  reporters.set(refused, true, 'Objective');
  reporters.set(saved, true, 'Rhythm');

  reporters.set(saved, false);

  expect(reporters.any()).toBe(true);
  expect(reporters.labels()).toEqual(['Objective']);
  reporters.set(refused, false);
  expect(reporters.any()).toBe(false);
});
