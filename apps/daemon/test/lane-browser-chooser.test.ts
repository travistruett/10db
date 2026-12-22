import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright-core';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mintId } from '@10db/contracts';
import { createTestStore } from '@10db/db';
import { systemClock } from '../src/clock';
import { createEventBus, createStateStore } from '../src/events';
import {
  launchPlaywrightDriver,
  type LaneBrowsers,
  type LaneBrowserSession,
} from '../src/lane-browser';
import { browserTools } from '../src/mcp/browser-tools';
import { launchOptions } from '../src/pictures';

// The browser is the stand-in: a page whose controls open a file chooser or don't, and whose chooser
// listeners come and go as Playwright's do. The tool, the file checks and the driver are the real ones;
// the launch's process ledger is left out, since it needs `ps`, which a sandbox may refuse.

interface Chosen {
  readonly name: string;
  readonly buffer: Buffer;
}

class FakePage extends EventEmitter {
  /** Real clicks, in order; a trial click is not one. */
  readonly clicks: string[] = [];
  /** What reached a file input, directly or through a chooser. */
  readonly sent: { readonly to: string; readonly files: readonly string[] }[] = [];
  readonly waiters = new Set<{ resolve(v: unknown): void; reject(e: Error): void }>();
  /** Aborts the call in flight, as its control is clicked. */
  cancel: () => void = () => undefined;

  private record(to: string, files: readonly Chosen[]): void {
    this.sent.push({ to, files: files.map((f) => `${f.name}:${f.buffer.toString()}`) });
  }

  /** The page opens its chooser: only a listener attached right now sees it. */
  openChooser(owner: string): void {
    for (const waiter of this.waiters) {
      waiter.resolve({
        setFiles: (files: readonly Chosen[]) => {
          this.record(owner, files);
          return Promise.resolve();
        },
      });
    }
    this.waiters.clear();
  }

  getByRef(ref: string) {
    return {
      click: (options: { trial?: boolean }) => {
        if (ref === 'gone') return Promise.reject(new Error('no element for ref gone'));
        if (options.trial === true) return Promise.resolve();
        this.clicks.push(ref);
        if (ref === 'button' || ref === 'cancels') this.openChooser(ref);
        if (ref === 'cancels' || ref === 'hangs') this.cancel();
        // An unrelated control: no chooser comes, and the wait for one runs out.
        if (ref === 'unrelated') {
          setImmediate(() => {
            for (const waiter of this.waiters) waiter.reject(new Error('Timeout exceeded'));
            this.waiters.clear();
          });
        }
        return Promise.resolve();
      },
      setInputFiles: (files: readonly Chosen[]) => {
        if (ref !== 'input') return Promise.reject(new Error('Node is not an HTMLInputElement'));
        this.record(ref, files);
        return Promise.resolve();
      },
    };
  }

  waitForEvent(_event: 'filechooser', options: { signal: AbortSignal }): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject };
      this.waiters.add(waiter);
      options.signal.addEventListener('abort', () => {
        this.waiters.delete(waiter);
        reject(new Error('aborted'));
      });
    });
  }

  url = () => 'http://127.0.0.1:1/';
  title = () => Promise.resolve('fixture');
  ariaSnapshot = () => Promise.resolve('- button "Upload Files" [ref=button]');
  evaluate = () => Promise.resolve(1);
  goto = () => Promise.resolve(null);
}

let root: string;
let page: FakePage;
let close: () => Promise<void>;
let run: (input: unknown, signal?: AbortSignal) => Promise<unknown>;

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), '10db-chooser-')));
  const copy = join(root, 'copy');
  mkdirSync(copy);
  writeFileSync(join(copy, 'fixture.txt'), 'the bytes');
  writeFileSync(join(root, 'outside.txt'), 'not yours');
  page = new FakePage();

  const context = Object.assign(new EventEmitter(), {
    route: () => Promise.resolve(),
    routeWebSocket: () => Promise.resolve(),
    newPage: () => Promise.resolve(page),
  });
  const browser = {
    newContext: () => Promise.resolve(context),
    isConnected: () => true,
    close: () => Promise.resolve(),
  };
  const driver = await launchPlaywrightDriver(
    launchOptions('/nowhere', 1, root, {}),
    systemClock,
    undefined,
    null,
    undefined,
    // The slice of Playwright's `Browser` the driver uses.
    () => Promise.resolve(browser as unknown as Browser),
  );
  await driver.open('http://127.0.0.1:1/', undefined, new AbortController().signal);

  const browsers: LaneBrowsers = {
    use: (_session, _signal, fn) =>
      fn(driver, { port: 0, takeRefused: () => [], revoke: () => undefined, close }, []),
    end: () => Promise.resolve(),
    close: () => driver.close(),
  };
  close = () => browsers.close();
  const session: LaneBrowserSession = {
    sessionId: mintId('Session'),
    projectId: mintId('Project'),
    taskId: mintId('Task'),
    workstreamId: mintId('Workstream'),
    copy,
    tempDir: copy,
    fileAccess: {
      checkout: copy,
      home: root,
      protectedReads: [],
      readList: [],
      configDir: copy,
      providerSessionId: null,
      sandboxTemp: { roots: [copy], own: copy },
    },
    registeredCheckouts: [],
    loopback: true,
    docker: false,
    builderApp: null,
    runtimeApp: null,
    copySignIn: null,
    members: () => [],
  };
  const store = createTestStore(() => new Date());
  const state = createStateStore(store.store, createEventBus());
  close = async () => {
    await browsers.close();
    store.close();
  };
  run = (input, signal) => {
    const tool = browserTools({
      state,
      dataDir: root,
      laneBrowser: { browsers, sessionOf: () => session },
      pictures: undefined,
      sessionId: session.sessionId,
      signal,
    }).find((t) => t.name === 'browser_upload');
    if (tool === undefined) throw new Error('browser_upload is not offered');
    return tool.run(input);
  };
});

afterEach(async () => {
  await close();
  rmSync(root, { recursive: true, force: true });
});

const chooser = (ref: string, paths = ['fixture.txt']) => ({ ref, paths, via: 'chooser' });
const notes = (answer: unknown): string =>
  typeof answer === 'string' ? answer : (answer as { notes: string[] }).notes.join('\n');

it('sends the checked bytes once to the chooser a named button opens, and clicks only when asked to', async () => {
  // Without `via`, a button is never clicked.
  const plain = await run({ ref: 'button', paths: ['fixture.txt'] });
  expect(notes(plain)).toContain('not an HTMLInputElement');
  // A refused file never reaches the button.
  expect(await run(chooser('button', ['../outside.txt']))).toContain('nothing was uploaded');
  expect(page.clicks).toEqual([]);
  expect(page.sent).toEqual([]);

  await run(chooser('button'));
  await run({ ref: 'input', paths: ['fixture.txt'] });
  expect(page.clicks).toEqual(['button']);
  expect(page.sent).toEqual([
    { to: 'button', files: ['fixture.txt:the bytes'] },
    { to: 'input', files: ['fixture.txt:the bytes'] },
  ]);
  expect(page.waiters.size).toBe(0);
});

it('takes no chooser that opens late: the page is loaded again before another chooser upload', async () => {
  // A control that can't be clicked leaves nothing owed.
  expect(notes(await run(chooser('gone')))).toContain('ref gone');
  expect(notes(await run(chooser('unrelated')))).toContain('no file chooser opened');
  expect(page.waiters.size).toBe(0);
  page.openChooser('late');

  expect(notes(await run(chooser('button')))).toContain('browser_open');
  expect(page.clicks).toEqual(['unrelated']);
  expect(page.sent).toEqual([]);

  page.emit('domcontentloaded');
  await run(chooser('button'));
  expect(page.sent).toEqual([{ to: 'button', files: ['fixture.txt:the bytes'] }]);
});

it.each(['hangs', 'cancels'])(
  'uploads nothing from a cancelled call, whether its chooser never came or just had (%s)',
  async (ref) => {
    const cancelled = new AbortController();
    page.cancel = () => {
      cancelled.abort();
    };
    await expect(run(chooser(ref), cancelled.signal)).rejects.toThrow();
    page.openChooser('late');
    await new Promise((resolve) => setImmediate(resolve));
    expect(page.waiters.size).toBe(0);
    expect(page.sent).toEqual([]);
  },
);
