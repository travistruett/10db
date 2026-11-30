import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GuestAdapter, mintId, ReviewLabel } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../database';
import * as schema from '../schema';
import { insertDevice } from './devices';
import { copyWithoutSecrets } from './offsite-copy';
import { upsertPushSubscription } from './push-subscriptions';
import { insertReviewLink, setReviewGeneration } from './review-links';
import type { Store } from './store';
import { createTestStore, seedProject } from './test-support';

const URL_MARKER = 'SECRETURLMARKER7f3a';
const COOKIE_MARKER = 'COOKIEMARKER9b2c';
const PUSH_MARKER = 'PUSHAUTHMARKER4d1e';

let store: Store;
let close: () => void;
let dir: string;

beforeEach(() => {
  ({ store, close } = createTestStore());
  dir = mkdtempSync(join(tmpdir(), '10db-offsite-'));
});
afterEach(() => {
  close();
  rmSync(dir, { recursive: true, force: true });
});

describe('copyWithoutSecrets', () => {
  it('leaves no review-link address, sign-in cookie or push key in the copied bytes', async () => {
    const project = seedProject(store);
    const { link } = store.write((w) =>
      insertReviewLink(w, {
        projectId: project.id,
        passId: mintId('Pass'),
        taskId: mintId('Task'),
        route: '/settings',
        name: 'Sam',
        stakeholderId: null,
        label: ReviewLabel.parse('abcdefgh234567abcdijklmnop'),
        hostname: 'abcdefgh234567abcdijklmnop.10db.page',
        secretHash: 'ab'.repeat(32),
        url: `https://x.example/#${URL_MARKER}`,
        passwordSet: false,
        commands: {
          build: 'make',
          start: 'serve',
          teardown: null,
          login: null,
          docker: false,
          browserHosts: [],
        },
        adapter: GuestAdapter.parse({}),
        expiresAt: '2026-12-05T00:00:00.000Z',
      }),
    ).value;
    store.write((w) =>
      setReviewGeneration(w, link.id, 1, { cookies: [`session=${COOKIE_MARKER}; Path=/`] }),
    );
    store.write((w) => {
      const deviceId = mintId('Device');
      insertDevice(w, deviceId, {
        label: 'Pixel',
        platform: 'android',
        tokenHash: 'cd'.repeat(32),
      });
      upsertPushSubscription(w, deviceId, {
        endpoint: 'https://push.example/endpoint',
        p256dh: 'p256dh-key',
        auth: PUSH_MARKER,
      });
    });
    const source = join(dir, 'nightly.sqlite');
    await store.db.$client.backup(source);
    const dest = join(dir, 'offsite.sqlite');

    copyWithoutSecrets(source, dest);

    const bytes = readFileSync(dest).toString('latin1');
    expect(bytes).not.toContain(URL_MARKER);
    expect(bytes).not.toContain(COOKIE_MARKER);
    expect(bytes).not.toContain(PUSH_MARKER);
    expect(readFileSync(source).toString('latin1')).toContain(URL_MARKER);
    const copy = openDatabase(dest);
    expect(copy.$client.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(
      copy
        .select()
        .from(schema.reviewLinks)
        .all()
        .map((row) => row.id),
    ).toEqual([link.id]);
    copy.$client.close();
  });
});
