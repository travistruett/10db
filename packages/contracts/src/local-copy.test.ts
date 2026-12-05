import { describe, expect, it } from 'vitest';
import { CopyId, copyNameFor } from './local-copy';

const copyId = CopyId.parse('3f2a9c4b7e1d');

describe('copyNameFor', () => {
  it.each([
    ['the approved shape', 'Amps', 'E2E repair', [], 'amps-10db-e2e-repair-3f2a'],
    [
      'filler words dropped and three words kept',
      '10db',
      'Add the retry to a failed gate run',
      [],
      '10db-10db-add-retry-failed-3f2a',
    ],
    [
      'a long project and long words',
      'Ampsio Marketing Platform',
      'Reconcile subscriptions automatically everywhere',
      [],
      'ampsio-marke-10db-reconcile-3f2a',
    ],
    [
      'a first word too long on its own',
      'Ampsio Marketing Platform',
      'Internationalisationalisation',
      [],
      'ampsio-marke-10db-internationalisat-3f2a',
    ],
    ['a one-word title', 'Amps', 'Onboarding', [], 'amps-10db-onboarding-3f2a'],
    ['only filler words', 'Amps', 'To the', [], 'amps-10db-task-3f2a'],
    ['nothing Latin', 'Проект', 'Починить', [], 'project-10db-task-3f2a'],
    [
      'a name a live copy holds',
      'Amps',
      'E2E repair',
      ['amps-10db-e2e-repair-3f2a'],
      'amps-10db-e2e-repair-9c4b',
    ],
  ])('names %s', (_case, projectName, title, taken, expected) => {
    const name = copyNameFor({ projectName, title, copyId }, new Set(taken));

    expect(name).toBe(expected);
    expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(name.length).toBeLessThanOrEqual(40);
  });
});
