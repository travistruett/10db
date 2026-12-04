import { SetAsideReason } from '@10db/contracts';
import { expect, it } from 'vitest';
import { untrustedReportBlock } from './finding-text';

// A report discussion answered "the report doesn't list removals" while the page showed a Filtered row about
// removed flags: the agent's copy of the report left out the set-aside items and the claims.

it('gives a report discussion the Filtered items and claims the report page shows', () => {
  const block = untrustedReportBlock(
    {
      input: 'What changed in Next.js?',
      brief: 'Three upgrades worth doing.',
      setAside: [
        {
          title: '16.4 and 16.5 removed experimental flags',
          reason: SetAsideReason.NotInStack,
          note: 'The project sets none of the removed flags.',
        },
      ],
      claims: [
        {
          claim: '16.5 fixes a critical RCE',
          url: 'https://nextjs.org/blog/next-16-5',
          seenAt: '2026-12-04T15:00:00.000Z',
        },
      ],
    },
    [],
  );
  expect(block).toContain('16.4 and 16.5 removed experimental flags (filtered: not in your stack)');
  expect(block).toContain('The project sets none of the removed flags.');
  expect(block).toContain(
    '16.5 fixes a critical RCE (https://nextjs.org/blog/next-16-5, seen 2026-12-04)',
  );
});
