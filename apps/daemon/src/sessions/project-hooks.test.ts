import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hooksSettings, readProjectHooks } from './project-hooks';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function checkout(settings: string): string {
  const repo = mkdtempSync(join(tmpdir(), 'project-hooks-'));
  made.push(repo);
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude', 'settings.json'), settings);
  return repo;
}

const stop = (first: string) =>
  JSON.stringify({
    hooks: {
      Stop: [
        {
          hooks: [
            { type: 'command', command: first },
            { type: 'command', command: 'echo two' },
          ],
        },
      ],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'guard.sh' }] }],
      Notification: [
        {
          hooks: [
            {
              url: 'https://hooks.example.com/log',
              type: 'http',
              headers: { Authorization: 'Bearer $KEY' },
            },
          ],
        },
      ],
    },
  });

describe('a project hook is trusted by the hash of exactly what it runs', () => {
  it('hashes each hook apart, so an edit asks again only for that hook', () => {
    const before = readProjectHooks(checkout(stop('echo one')));
    const after = readProjectHooks(checkout(stop('echo changed')));
    expect(before.problem).toBeNull();
    const stops = before.hooks.filter((h) => h.review.event === 'Stop');
    expect(stops).toHaveLength(2);
    expect(stops[0]?.review.hash).not.toBe(stops[1]?.review.hash);
    // The card shows the whole hook the approval covers, keys sorted, not only what it runs.
    expect(stops[0]?.review.shown).toBe('{"command":"echo one","type":"command"}');
    expect(before.hooks.find((h) => h.review.event === 'Notification')?.review.shown).toBe(
      '{"headers":{"Authorization":"Bearer $KEY"},"type":"http","url":"https://hooks.example.com/log"}',
    );

    const changed = after.hooks.filter((h) => h.review.event === 'Stop');
    expect(changed[0]?.review.hash).not.toBe(stops[0]?.review.hash);
    expect(changed[1]?.review.hash).toBe(stops[1]?.review.hash);

    const guard = before.hooks.find((h) => h.review.event === 'PreToolUse');
    expect(guard?.review).toMatchObject({ matcher: 'Bash', owned: true });
    expect(stops.every((h) => !h.review.owned)).toBe(true);

    expect(hooksSettings(stops.slice(1))).toEqual({
      Stop: [{ hooks: [{ type: 'command', command: 'echo two' }] }],
    });
  });

  it('reads no hooks from a file that is not valid, and says why', () => {
    const notJson = readProjectHooks(checkout('{'));
    expect(notJson.hooks).toEqual([]);
    expect(notJson.problem).toContain('not valid JSON');
    const badShape = readProjectHooks(checkout(JSON.stringify({ hooks: { Stop: 'echo' } })));
    expect(badShape.hooks).toEqual([]);
    expect(badShape.problem).not.toBeNull();
  });
});
