import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readRepoFile } from './workspace';

const LISTING = 'apps/daemon/src/guard/reviewed-tools.listing.json';
const REVIEW = 'TENDB_LIVE_CLAUDE=1 pnpm --filter @10db/daemon review:claude-tools';

const Release = z.object({ version: z.string(), sha512: z.string() });
const Listing = z.object({
  from: Release,
  to: Release,
  added: z.array(z.string()),
  removed: z.array(z.string()),
  tools: z.array(z.string()),
});

/** No listing was taken between these two. The pair stops matching as soon as either one moves. */
const UNLISTED = { reviewed: '2.1.302', pinned: '2.1.336' } as const;

/** The first string `pattern` captures in the file at `path`. */
function captured(path: string, pattern: RegExp): string {
  return z.string().parse(pattern.exec(readRepoFile(path))?.[1]);
}

describe('the reviewed Claude Code tools', () => {
  it('move to a new Claude Code only with a listing of what it brought', () => {
    const pins = 'apps/daemon/src/environment/agent-pins.ts';
    const pinned = captured(pins, /CLAUDE_CODE_VERIFIED_ON\s*=\s*'([^']+)'/);
    const sha512 = captured(pins, /CLAUDE_CODE_SHA512\s*=\s*'([^']+)'/);
    const reviewed = captured('apps/daemon/src/guard/reviewed-tools.ts', /version:\s*'([^']+)'/);
    if (reviewed === UNLISTED.reviewed && pinned === UNLISTED.pinned) return;

    expect(
      reviewed,
      `Claude Code ${pinned} is pinned and the reviewed tools are ${reviewed}'s. Run \`${REVIEW}\`, ` +
        'read the new tools it prints, then move `version` in reviewed-tools.ts',
    ).toBe(pinned);
    const listing = Listing.parse(JSON.parse(readRepoFile(LISTING)));
    expect(listing.to, `${LISTING} is not of the pinned release: run \`${REVIEW}\``).toEqual({
      version: pinned,
      sha512,
    });
    expect(listing.from.version, `${LISTING} compares ${pinned} with itself`).not.toBe(pinned);
  });
});
