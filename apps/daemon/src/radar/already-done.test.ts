import { describe, expect, it } from 'vitest';
import { alreadyUpgraded, upgradeAsk } from './already-done';

const manifest = (dependencies: Record<string, string>): string => JSON.stringify({ dependencies });
const NEXT = manifest({ next: '16.5.1', react: '^19.2.8', '@next/mdx': '16.5.1' });

/** A finding's own words, the way the check puts them together. */
const done = (
  finding: { title?: string; nextStep: string; about?: string },
  manifests: readonly string[] = [NEXT],
): boolean => {
  const ask = upgradeAsk(`${finding.title ?? ''}\n${finding.nextStep}`);
  return (
    ask !== null &&
    alreadyUpgraded(ask, `${finding.title ?? ''}\n${finding.about ?? ''}`, manifests)
  );
};

describe('an upgrade a project already made', () => {
  it.each([
    [
      'an ask that names no package, named by its sources',
      {
        title: 'Patch the development server',
        nextStep: 'Size the upgrade first. Update to 16.5.0, then regenerate the lockfile.',
        about: 'The latest release is 16.5.0.\nNext.js 16.3.8\nNext.js 16.5',
      },
    ],
    [
      'one asked for in the title and again in the step',
      {
        title: 'Upgrade Next.js 16.3.5 to 16.5.0 for the security fixes',
        nextStep:
          'Bump `next` and the three `@next/*` packages to 16.5.0 and refresh the lockfile.',
      },
    ],
    ['a bare name with where it moves from', { nextStep: 'Bump react from 19.1.0 to 19.2.8.' }],
    ['a scoped name', { nextStep: 'Update @next/mdx to 16.5.0' }],
  ])('is done: %s', (_, finding) => {
    expect(done(finding)).toBe(true);
  });

  it.each([
    ['a version the project is not at yet', { nextStep: 'Update `next` to 16.6.0.' }],
    [
      'a package the project does not hold',
      { nextStep: "Update the backend's Django pin to 6.1.4" },
    ],
    ['no version in full', { title: 'Bump TypeScript to 7.1 once stable', nextStep: 'Wait.' }],
    ['a pre-release', { nextStep: 'Update `next` to 16.5.0-canary.3' }],
    ['two upgrades', { nextStep: 'Update `next` to 16.5.0. Update `react` to 19.2.0.' }],
    [
      'a word that only looks like the package',
      { nextStep: 'Update to 16.5.0', about: 'The next step.' },
    ],
    ['an ask not to', { nextStep: 'Do not update `next` to 16.5.0 yet.' }],
    ['a warning', { nextStep: 'Never upgrade `next` to 16.5.0: it drops the old router.' }],
    ['a way back', { nextStep: 'Move `next` back to 16.4.0.' }],
    [
      'a second package that is behind',
      { nextStep: 'Update `next` to 16.5.0. Update `react` to 16.5.0, then `eslint` to 16.5.0.' },
      [manifest({ next: '16.5.1', react: '16.4.0' })],
    ],
    [
      'a package of the named scope that is behind',
      { nextStep: 'Bump `next` and the `@next/*` packages to 16.5.0.' },
      [manifest({ next: '16.5.1', '@next/mdx': '16.4.0' })],
    ],
  ])('is not done: %s', (_, finding, manifests = [NEXT]) => {
    expect(done(finding, manifests)).toBe(false);
  });

  it('is not done while one manifest is behind, or names no plain version', () => {
    const ask = { nextStep: 'Update `next` to 16.5.0' };
    expect(done(ask, [NEXT, manifest({ next: '16.4.0' })])).toBe(false);
    expect(done(ask, [manifest({ next: 'latest' })])).toBe(false);
    expect(done(ask, ['not json'])).toBe(false);
  });
});
