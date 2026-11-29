import {
  CreateInstallAnswer,
  CreateLinkAnswer,
  MailBatch,
  ShellSendAnswer,
  ShellState,
} from '@10db/contracts';
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStandin, type Standin } from './standin.ts';

// The router's permissions, through the built Worker under Miniflare: what a scanner, a wrong secret,
// another origin, a retried Send and the Mac's answers can and can't do.

let standin: Standin;

beforeAll(async () => {
  standin = await startStandin();
}, 120_000);

afterAll(async () => {
  await standin.close();
});

const base32 = (length: number) =>
  Array.from(randomBytes(length), (byte) =>
    'abcdefghijklmnopqrstuvwxyz234567'.charAt(byte % 32),
  ).join('');

const shellOrigin = (label: string) => `http://${label}.${standin.domain}:${String(standin.port)}`;
const appOrigin = (label: string) =>
  `http://app-${label}.${standin.domain}:${String(standin.port)}`;

async function control(token: string, method: string, path: string, body?: unknown) {
  return standin.fetch(`${standin.url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function connect(): Promise<string> {
  const made = await control(standin.setupKey, 'POST', '/installs', {
    v: 1,
    doorSocket: '/nowhere/door.sock',
  });
  expect(made.status).toBe(200);
  const { controlToken } = CreateInstallAnswer.parse(await made.json());
  const key = randomBytes(32).toString('base64');
  expect((await control(controlToken, 'PUT', '/door-key', { v: 1, key })).status).toBe(204);
  return controlToken;
}

async function newLink(token: string, password?: string) {
  const secret = randomBytes(24).toString('base64url');
  const salt = randomBytes(16);
  const made = await control(token, 'POST', '/links', {
    v: 1,
    secretHash: createHash('sha256').update(secret).digest('hex'),
    password:
      password === undefined
        ? null
        : {
            hash: pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('hex'),
            salt: salt.toString('hex'),
          },
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    names: { builder: 'Travis', reviewer: 'Mark' },
  });
  expect(made.status).toBe(200);
  return { label: CreateLinkAnswer.parse(await made.json()).label, secret };
}

async function shellPost(
  label: string,
  path: string,
  body: unknown,
  origin: string | null,
  cookie = '',
) {
  return standin.fetch(`${shellOrigin(label)}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(origin === null ? {} : { origin }),
      ...(cookie === '' ? {} : { cookie }),
    },
    body: JSON.stringify(body),
  });
}

/** Signs in from the shell's own origin; the session cookie. */
async function signIn(label: string, secret: string): Promise<string> {
  const entered = await shellPost(label, '/__10db/enter', { v: 1, secret }, shellOrigin(label));
  expect(entered.status).toBe(200);
  return (entered.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

function send(sendId: string, texts: string[]) {
  return {
    v: 1,
    sendId,
    notes: texts.map((text) => ({ route: '/settings', pick: null, text })),
    sentAt: new Date().toISOString(),
  };
}

async function shellState(label: string, cookie: string) {
  return standin.fetch(`${shellOrigin(label)}/__10db/state`, { headers: { cookie } });
}

async function mail(token: string) {
  const answer = await control(token, 'GET', '/mail');
  expect(answer.status).toBe(200);
  return MailBatch.parse(await answer.json()).notes;
}

async function objectFiles(dir = standin.persistDir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sqlite'))
    .map((entry) => `${entry.parentPath}/${entry.name}`)
    .sort();
}

describe('the router', () => {
  it('answers a bad label tag with "This link has ended" and makes no Durable Object', async () => {
    await connect();
    const before = await objectFiles();
    expect(before).not.toEqual([]);
    const label = `${base32(18)}${base32(8)}`;
    const pages = await Promise.all(
      [`${shellOrigin(label)}/`, `${appOrigin(label)}/`].map((url) => standin.fetch(url)),
    );
    const entered = await shellPost(
      label,
      '/__10db/enter',
      { v: 1, secret: 'x' },
      shellOrigin(label),
    );
    const forged = `rc1.${base32(8)}.${base32(16)}.${randomBytes(32).toString('base64url')}`;
    const pulled = await control(forged, 'GET', '/mail');
    expect(await objectFiles()).toEqual(before);
    for (const page of pages) {
      expect(page.status).toBe(410);
      expect(await page.text()).toContain('This link has ended');
    }
    expect(entered.status).toBe(410);
    expect(pulled.status).toBe(401);
  });

  it('never hashes the password for a wrong secret', async () => {
    const token = await connect();
    const { label, secret } = await newLink(token, 'correct horse');
    for (const body of [
      { v: 1, secret: 'wrong', password: 'wrong' },
      { v: 1, secret: 'wrong', password: 'correct horse' },
    ]) {
      expect((await shellPost(label, '/__10db/enter', body, shellOrigin(label))).status).toBe(410);
    }
    // The first wrong password the link has counted waits one second; a counted wrong secret would wait longer.
    const wrong = await shellPost(
      label,
      '/__10db/enter',
      { v: 1, secret, password: 'wrong' },
      shellOrigin(label),
    );
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ v: 1, error: 'wrong_password' });
    expect(wrong.headers.get('retry-after')).toBe('1');
    // The wait is enforced: the right password inside it is refused without being hashed.
    const early = await shellPost(
      label,
      '/__10db/enter',
      { v: 1, secret, password: 'correct horse' },
      shellOrigin(label),
    );
    expect([early.status, early.headers.get('retry-after')]).toEqual([401, '1']);
  });

  it("refuses enter and notes from any origin but the shell's own, and the door's paths on the app's host", async () => {
    const token = await connect();
    const { label, secret } = await newLink(token);
    for (const origin of [appOrigin(label), 'http://evil.example', null]) {
      expect((await shellPost(label, '/__10db/enter', { v: 1, secret }, origin)).status).toBe(403);
    }
    const cookie = await signIn(label, secret);
    for (const origin of [appOrigin(label), 'http://evil.example', null]) {
      const sent = await shellPost(
        label,
        '/__10db/notes',
        send('send_origin1', ['x']),
        origin,
        cookie,
      );
      expect(sent.status).toBe(403);
    }
    expect(await mail(token)).toEqual([]);
    const preview = cookie.replace(/^[^=]+=/, '__Host-tendb-preview=');
    for (const path of [
      '//__10db/mail',
      '/x/..//__10db/mail',
      '/__10DB/mail',
      '/__10db',
      '/%5F_10db/hello',
    ]) {
      const own = await standin.fetch(`${appOrigin(label)}${path}`, {
        headers: { cookie: preview },
      });
      expect([path, own.status]).toEqual([path, 404]);
    }
  });

  it('stores a repeated sendId once', async () => {
    const token = await connect();
    const { label, secret } = await newLink(token);
    const cookie = await signIn(label, secret);
    const body = send('send_repeat1', ['The button is too small.', 'The title is cut off.']);
    const first = await shellPost(label, '/__10db/notes', body, shellOrigin(label), cookie);
    const again = await shellPost(label, '/__10db/notes', body, shellOrigin(label), cookie);
    expect(first.status).toBe(200);
    expect(again.status).toBe(200);
    const ids = ShellSendAnswer.parse(await first.json()).notes.map((note) => note.id);
    expect(ShellSendAnswer.parse(await again.json()).notes.map((note) => note.id)).toEqual(ids);
    expect((await mail(token)).map((note) => note.id)).toEqual(ids);
  });

  it('keeps offering the unanswered notes of a revoked link until the install is deleted', async () => {
    const token = await connect();
    const { label, secret } = await newLink(token);
    const cookie = await signIn(label, secret);
    const sent = await shellPost(
      label,
      '/__10db/notes',
      send('send_revoke1', ['one', 'two']),
      shellOrigin(label),
      cookie,
    );
    const ids = ShellSendAnswer.parse(await sent.json()).notes.map((note) => note.id);
    expect((await control(token, 'PUT', `/links/${label}`, { v: 1, ended: true })).status).toBe(
      204,
    );
    expect((await shellState(label, cookie)).status).toBe(410);
    expect((await mail(token)).map((note) => note.id)).toEqual(ids);
    expect((await control(token, 'DELETE', '/install')).status).toBe(204);
    const entered = await shellPost(label, '/__10db/enter', { v: 1, secret }, shellOrigin(label));
    const pulled = await control(token, 'GET', '/mail');
    expect([entered.status, pulled.status]).toEqual([410, 401]);
  });

  it('marks a refused note undelivered and never offers it again', async () => {
    const token = await connect();
    const { label, secret } = await newLink(token);
    const cookie = await signIn(label, secret);
    const sent = await shellPost(
      label,
      '/__10db/notes',
      send('send_refuse1', ['refused', 'waiting']),
      shellOrigin(label),
      cookie,
    );
    const [refused, waiting] = ShellSendAnswer.parse(await sent.json()).notes.map(
      (note) => note.id,
    );
    const acked = await control(token, 'POST', '/mail/ack', {
      v: 1,
      answers: [{ id: refused, answer: 'refused', reason: 'malformed' }],
    });
    expect(acked.status).toBe(204);
    expect((await mail(token)).map((note) => note.id)).toEqual([waiting]);
    const state = ShellState.parse(await (await shellState(label, cookie)).json());
    expect(state.notes.map((note) => [note.id, note.status])).toEqual([
      [refused, 'undelivered'],
      [waiting, 'sent'],
    ]);
  });
});
