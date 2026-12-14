import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reconcileNotifications } from './notification-cleanup';
import { InboxItemId } from '@10db/contracts';
import { inboxItemDto } from '../test/fixtures';

const WORKER_SOURCE = readFileSync(
  resolve(import.meta.dirname, '../../served-public/sw.js'),
  'utf8',
);
const ORIGIN = 'https://mac.example.ts.net';
const SHELL_URL = '/app/app.html';
/** `PAGE_WAIT_MS` in sw.js. */
const PAGE_WAIT_MS = 3_000;

interface FakeResponse {
  readonly ok: boolean;
  readonly label: string;
  clone(): FakeResponse;
}

function response(label: string): FakeResponse {
  const made: FakeResponse = { ok: true, label, clone: () => made };
  return made;
}

interface WorkerEvent {
  readonly request?: unknown;
  readonly data?: { json(): unknown };
  readonly respondWith?: (answer: Promise<FakeResponse>) => void;
  readonly waitUntil?: (work: Promise<unknown>) => void;
}

type WorkerHandler = (event: WorkerEvent) => void;

/** Runs the worker's source against a fake scope: the kept shell, the network, and the fetch listener. */
function loadWorker(
  network: () => Promise<FakeResponse>,
  keeping: () => Promise<void> = () => Promise.resolve(),
) {
  const kept = new Map<string, FakeResponse>();
  const handlers = new Map<string, WorkerHandler>();
  const messages: unknown[] = [];
  const shown: unknown[] = [];
  const cache = {
    // Storing a page finishes once `keeping` does, as it does only after the whole body is read.
    put: async (key: string, value: FakeResponse) => {
      await keeping();
      kept.set(key, value);
    },
    keys: () => Promise.resolve([]),
    delete: () => Promise.resolve(true),
  };
  const scope = {
    location: { origin: ORIGIN },
    registration: {
      showNotification: (_title: string, options: unknown) => {
        shown.push(options);
        return Promise.resolve();
      },
    },
    clients: {
      matchAll: () =>
        Promise.resolve([{ postMessage: (message: unknown) => messages.push(message) }]),
    },
    addEventListener: (type: string, handler: WorkerHandler) => {
      handlers.set(type, handler);
    },
  };
  const caches = {
    open: () => Promise.resolve(cache),
    match: (key: string) => Promise.resolve(kept.get(key)),
  };
  runInNewContext(WORKER_SOURCE, {
    self: scope,
    caches,
    fetch: network,
    URL,
    // The test's clock (fake timers), looked up when the worker asks.
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => {
      clearTimeout(timer);
    },
  });
  return {
    kept,
    open(): Promise<FakeResponse> {
      let answer: Promise<FakeResponse> | undefined;
      const fetchHandler = handlers.get('fetch');
      if (!fetchHandler) throw new Error('the worker listens for no fetch');
      fetchHandler({
        request: { method: 'GET', mode: 'navigate', url: `${ORIGIN}/app/inbox` },
        respondWith: (given) => {
          answer = given;
        },
      });
      if (!answer) throw new Error('the worker did not answer the page load');
      return answer;
    },
    async push(payload: unknown): Promise<void> {
      let work: Promise<unknown> | undefined;
      const pushHandler = handlers.get('push');
      if (!pushHandler) throw new Error('the worker listens for no push');
      pushHandler({
        data: { json: () => payload },
        waitUntil: (given) => {
          work = given;
        },
      });
      if (!work) throw new Error('the worker did not keep the push');
      await work;
    },
    messages,
    shown,
  };
}

describe('the phone app worker opening the page', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens the kept shell when the Mac does not answer, so the app can say it cannot reach it', async () => {
    // Tailscale off: the phone still holds the Mac's address and the request hangs.
    let lateAnswer: (value: FakeResponse) => void = () => undefined;
    const worker = loadWorker(
      () =>
        new Promise<FakeResponse>((resolve) => {
          lateAnswer = resolve;
        }),
    );
    worker.kept.set(SHELL_URL, response('kept shell'));

    const opened = worker.open();
    await vi.advanceTimersByTimeAsync(PAGE_WAIT_MS);
    expect((await opened).label).toBe('kept shell');

    // An answer that comes after the shell was opened is not kept in its place: its files were never fetched.
    lateAnswer(response('late page'));
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.kept.get(SHELL_URL)?.label).toBe('kept shell');
  });

  it('shows the Mac’s page when it answers, and keeps it for next time', async () => {
    const worker = loadWorker(() => Promise.resolve(response('new build')));
    worker.kept.set(SHELL_URL, response('kept shell'));

    expect((await worker.open()).label).toBe('new build');
    expect(worker.kept.get(SHELL_URL)?.label).toBe('new build');
  });

  it('does not let a slow keeping of the page it opened be undone by the wait running out', async () => {
    // The Mac's page arrives just inside the wait; storing it takes past it (a long body on a slow route).
    let finishKeeping: () => void = () => undefined;
    const worker = loadWorker(
      () =>
        new Promise<FakeResponse>((resolve) =>
          setTimeout(() => {
            resolve(response('new build'));
          }, 2_900),
        ),
      () =>
        new Promise<void>((resolve) => {
          finishKeeping = resolve;
        }),
    );
    worker.kept.set(SHELL_URL, response('kept shell'));

    const opened = worker.open();
    await vi.advanceTimersByTimeAsync(PAGE_WAIT_MS);
    expect((await opened).label).toBe('new build');

    // The page opened is the one kept, so the files it fetches are the ones its shell names.
    finishKeeping();
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.kept.get(SHELL_URL)?.label).toBe('new build');
  });

  it('opens the Mac’s page even when keeping it fails', async () => {
    const worker = loadWorker(
      () => Promise.resolve(response('new build')),
      () => Promise.reject(new Error('quota')),
    );
    worker.kept.set(SHELL_URL, response('kept shell'));

    expect((await worker.open()).label).toBe('new build');
  });
});

describe('the phone app notification cleanup', () => {
  it('closes only this worker’s notifications proven stale by a successful current Inbox read', async () => {
    const stale = 'inb_019b1e00-0000-7000-8000-000000000001';
    const current = 'inb_019b1e00-0000-7000-8000-000000000002';
    const foreign = 'inb_019b1e00-0000-7000-8000-000000000003';
    const fresh = 'inb_019b1e00-0000-7000-8000-000000000004';
    const closed: string[] = [];
    const quiet = inboxItemDto({ detail: { noPush: true } });
    const notices = [
      { tag: stale, data: { id: stale }, close: () => closed.push('stale') },
      { tag: current, data: { id: current }, close: () => closed.push('current') },
      { tag: quiet.id, data: { id: quiet.id }, close: () => closed.push('quiet') },
      { tag: 'other-tag', data: { id: foreign }, close: () => closed.push('foreign') },
    ];
    const registration = { getNotifications: () => Promise.resolve(notices) };

    await reconcileNotifications(registration, () => {
      // A push shown while the read is in flight is outside the snapshot and must stay usable.
      notices.push({ tag: fresh, data: { id: fresh }, close: () => closed.push('new') });
      return Promise.resolve([
        inboxItemDto({ id: InboxItemId.parse(current) }),
        quiet,
        inboxItemDto({ id: InboxItemId.parse(fresh) }),
      ]);
    });

    expect(closed).toEqual(['stale', 'quiet']);

    await expect(
      reconcileNotifications(registration, () => Promise.reject(new Error('Mac unavailable'))),
    ).rejects.toThrow('Mac unavailable');
    expect(closed).toEqual(['stale', 'quiet']);
  });
});

describe('the phone app worker receiving a notification', () => {
  it('tells an active page only after the notification is visible', async () => {
    const worker = loadWorker(() => Promise.resolve(response('page')));

    await worker.push({
      kind: 'question',
      headline: 'Choose one',
      inboxItemId: 'inb_019b1e00-0000-7000-8000-000000000001',
    });

    expect(worker.shown).toHaveLength(1);
    expect(worker.messages).toEqual([{ type: 'notification-shown' }]);
  });
});
