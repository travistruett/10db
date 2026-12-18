import { expect, it } from 'vitest';
import { hasChangeClassifier } from './watchpoints';

it('classifies contract and SQL globs, and a long repetitive one without stalling', () => {
  const covers = (glob: string) =>
    hasChangeClassifier({ key: 'custom', starter: null, globs: [glob] });
  expect(covers('packages/contracts/src/**/*.ts')).toBe(true);
  expect(covers('db/**/*.sql')).toBe(true);
  expect(covers('contracts/a.ts')).toBe(false);
  expect(covers('src/**/*.ts')).toBe(false);
  expect(covers(`${'/contracts/'.repeat(50_000)}x`)).toBe(false);
});
