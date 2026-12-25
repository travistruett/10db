import { describe, expect, it } from 'vitest';
import { scanOutbound } from '../stakeholders';
import { shownText } from './story-player';

// A story on 10db's own Settings was once flagged on every step.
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
