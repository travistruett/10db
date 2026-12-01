import { describe, expect, it } from 'vitest';
import { scanOutbound } from '../stakeholders';
import { shownText } from './story-player';

// Value: protects=a story is not refused as flagged only because the page has links;
// fails_when=link targets in the aria snapshot reach the outbound scan, where each reads as a file path;
// why_new=escaped bug: a story on 10db's own Settings was flagged on every step in a real run;
// no_claim=text the page shows is scanned (the scan's own tests cover that).
describe('shownText', () => {
  it('leaves link targets out of what the outbound scan reads, and keeps what the page shows', () => {
    const aria = [
      '- link "Settings":',
      '  - /url: /settings/overview',
      '- paragraph: Open /Users/someone/project/secret.txt',
    ].join('\n');
    expect(scanOutbound(aria).length).toBeGreaterThan(0);
    const shown = shownText(aria);
    expect(shown).not.toContain('/settings/overview');
    expect(scanOutbound(shown.split('\n').slice(0, 1).join('\n'))).toEqual([]);
    expect(scanOutbound(shown).length).toBeGreaterThan(0);
  });
});
