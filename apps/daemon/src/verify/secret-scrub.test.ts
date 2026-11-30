import { describe, expect, it } from 'vitest';
import { createSecretScrubber } from './secret-scrub';

const KEY = 'sk-or-v1-0123456789abcdef';

/** Feeds `chunks` through one scrubber and answers everything it let out. */
function scrub(chunks: readonly string[]): string {
  const s = createSecretScrubber({ name: 'OPENROUTER_API_KEY', value: KEY });
  return chunks.map((c) => s.push(c)).join('') + s.end();
}

describe('the scrubber over a run’s output', () => {
  it('replaces the key wherever the chunks split it, and changes nothing else', () => {
    const text = `key=${KEY}\nagain ${KEY} done sk-or-v1-not-it\n`;
    const want = 'key=[OPENROUTER_API_KEY]\nagain [OPENROUTER_API_KEY] done sk-or-v1-not-it\n';
    for (let at = 0; at <= text.length; at += 1)
      for (let second = at; second <= text.length; second += 3)
        expect(scrub([text.slice(0, at), text.slice(at, second), text.slice(second)])).toBe(want);
  });
});
