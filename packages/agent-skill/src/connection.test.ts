import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENT_SKILL_TOKEN_FILE, SkillMailboxFile } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { connectionFrom, httpApi } from './connection';
import { TendbError } from './errors';
import { sendThroughMailbox } from './mailbox-fetch';

const TOKEN_PATH = `/app/${AGENT_SKILL_TOKEN_FILE}`;

const files = (map: Record<string, string>) => (path: string) => {
  const text = map[path];
  if (text === undefined) throw new Error('ENOENT');
  return text;
};

describe('connectionFrom', () => {
  const rows: { name: string; files: Record<string, string>; message: string }[] = [
    { name: 'no daemon.json', files: {}, message: "10db isn't running" },
    {
      name: 'no agent-skill-token, as from an older app',
      files: { '/app/daemon.json': '{"port":1}', '/app/ui-token': 't' },
      message: "10db isn't running, or is older than this skill",
    },
    {
      name: 'a non-integer port',
      files: { '/app/daemon.json': '{"port":"x"}', [TOKEN_PATH]: 't' },
      message: 'daemon.json has no port',
    },
  ];
  it.each(rows)('says so for $name', ({ files: f, message }) => {
    expect(() => connectionFrom('/app', files(f))).toThrow(message);
  });

  const tokens: { name: string; token: string }[] = [
    { name: 'an empty token', token: '\n' },
    { name: 'a token with a space inside', token: 'to ken' },
    { name: 'a token with a newline inside', token: 'to\nken' },
    { name: 'a token with a control character', token: 'to\u0007ken' },
  ];
  it.each(tokens)("says 10db isn't running for $name", ({ token }) => {
    const f = files({ '/app/daemon.json': '{"port":1}', [TOKEN_PATH]: token });
    expect(() => connectionFrom('/app', f)).toThrow("10db isn't running");
  });

  it('reads the port and trims the token', () => {
    const conn = connectionFrom(
      '/app',
      files({
        '/app/daemon.json': '{"port":4321}',
        '/app/ui-token': 'the-windows',
        [TOKEN_PATH]: 'tok\n',
      }),
    );
    expect(conn).toEqual({ base: 'http://127.0.0.1:4321', token: 'tok', mailbox: null });
  });
});

describe('httpApi', () => {
  const conn = { base: 'http://127.0.0.1:1', token: 'tok' };
  function fake(status: number, body: string) {
    const seen: { url: string; headers: Record<string, string>; body: unknown }[] = [];
    const impl: typeof fetch = (input, init) => {
      seen.push({
        url: input instanceof Request ? input.url : input.toString(),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: init?.body,
      });
      return Promise.resolve(new Response(body, { status }));
    };
    return { impl, seen };
  }

  it('sends the version header only when given', async () => {
    const withVersion = fake(200, '{"a":1}');
    expect(await httpApi(conn, 'v1', withVersion.impl)('GET', '/x')).toEqual({ a: 1 });
    expect(withVersion.seen[0]?.headers['x-10db-skill-version']).toBe('v1');
    expect(withVersion.seen[0]?.headers['authorization']).toBe('Bearer tok');
    const without = fake(200, '');
    expect(await httpApi(conn, null, without.impl)('GET', '/x')).toBeNull();
    expect(without.seen[0]?.headers).not.toHaveProperty('x-10db-skill-version');
  });

  it('sends a JSON body with its content type', async () => {
    const f = fake(200, '{}');
    await httpApi(conn, null, f.impl)('POST', '/x', { a: 1 });
    expect(f.seen[0]?.headers['content-type']).toBe('application/json');
    expect(f.seen[0]?.body).toBe('{"a":1}');
  });

  it('turns a 401 into the token message', async () => {
    const f = fake(401, 'no');
    await expect(httpApi(conn, null, f.impl)('GET', '/x')).rejects.toThrow(
      'refused the token (401)',
    );
  });

  it('turns a 409 skill_version into its message verbatim', async () => {
    const f = fake(409, JSON.stringify({ error: 'skill_version', message: 'Restart 10db.' }));
    await expect(httpApi(conn, 'v1', f.impl)('GET', '/x')).rejects.toMatchObject({
      message: 'Restart 10db.',
    });
  });

  it('keeps the status on any other failure', async () => {
    const f = fake(404, 'gone');
    const error = await httpApi(conn, null, f.impl)('GET', '/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TendbError);
    expect(error).toMatchObject({ status: 404, message: 'GET /x failed with 404: gone' });
  });

  it('says 10db may be closed when the connect fails and there is no mailbox', async () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    const impl: typeof fetch = () =>
      Promise.reject(new TypeError('fetch failed', { cause: refused }));
    const error = await httpApi(conn, null, impl)('GET', '/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TendbError);
    expect(error).toMatchObject({
      message:
        "Couldn't reach 10db at http://127.0.0.1:1. Is the app open? daemon.json may be stale.",
    });
  });

  // A call that failed after the connect may have run, so it is never sent again through the mailbox.
  it('does not send a call again when the fetch failed after connecting', async () => {
    const impl: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));
    const withMailbox = { ...conn, mailbox: '/nowhere/mailbox' };
    await expect(httpApi(withMailbox, null, impl)('POST', '/x', {})).rejects.toThrow(
      'The call may have run',
    );
  });
});

describe('sendThroughMailbox', () => {
  // Other processes of this user can read the mailbox, so the token must never be written into it.
  it('writes a signed request that holds no token', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mailbox-'));
    try {
      const written: string[] = [];
      // The daemon's part, played when the skill first waits: read what lies there, then answer.
      const clock = {
        now: () => 1_000,
        wait: () => {
          for (const name of readdirSync(dir)) {
            written.push(readFileSync(join(dir, name), 'utf8'));
            if (!name.endsWith(SkillMailboxFile.Request)) continue;
            const id = name.slice(0, -SkillMailboxFile.Request.length);
            writeFileSync(
              join(dir, `${id}${SkillMailboxFile.Response}`),
              JSON.stringify({ status: 200, body: Buffer.from('{"ok":true}').toString('base64') }),
            );
          }
          return Promise.resolve();
        },
      };
      const response = await sendThroughMailbox(
        dir,
        'the-skill-token',
        { method: 'POST', path: '/x', headers: { 'x-a': 'b' }, body: { text: '{"a":1}' } },
        clock,
      );
      expect(await response.json()).toEqual({ ok: true });
      const request = written.find((text) => text.includes('"signature"'));
      expect(request).toMatch(/"signature":"[0-9a-f]{64}"/);
      expect(written.join('\n')).not.toContain('the-skill-token');
      expect(written.join('\n').toLowerCase()).not.toContain('authorization');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
