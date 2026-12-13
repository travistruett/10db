import { spawn } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { BrowserAnswer, mintId } from '@10db/contracts';
import { createTestStore } from '@10db/db';
import { systemClock } from '../src/clock';
import { loadDataDirEnv, loadEnv } from '../src/env';
import { downloadFile, ensurePinned, extractZipWithTar } from '../src/environment';
import { createEventBus, createStateStore } from '../src/events';
import { createLaneBrowsers, launchPlaywrightDriver, systemPortReaders } from '../src/lane-browser';
import { silentLogger } from '../src/log';
import { browserTools } from '../src/mcp/browser-tools';
import { BROWSER_PIN, createBrowserLaunches } from '../src/pictures';
import { defaultDataDir } from '../src/runtime-files';
import { createLedgerSweep, systemProcessTable } from '../src/sandbox';
import { tempDir, waitForAsync } from './fixtures';

const PAGE = `<title>upload</title>
<input id="hidden" type="file" style="display:none">
<button onclick="document.getElementById('hidden').click()">Upload Files</button>
<button>Delete draft</button>
<input id="direct" type="file" aria-label="Direct">
<script>
  for (const input of document.querySelectorAll('input'))
    input.addEventListener('change', async () => {
      for (const file of input.files)
        await fetch('/got/' + input.id + '/' + file.name, { method: 'POST', body: await file.text() });
    });
</script>`;

/** The lane's own server, a child of its own: the page, and each file it was posted. */
const SERVER = `
  const got = [];
  const server = require('node:http').createServer((req, res) => {
    if (req.url === '/got') { res.end(JSON.stringify(got)); return; }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => { got.push({ to: req.url, body }); res.end(); });
      return;
    }
    res.setHeader('content-type', 'text/html');
    res.end(process.env.PAGE);
  });
  server.listen(0, '127.0.0.1', () => console.log(server.address().port));
`;

it.skipIf(loadEnv(process.env).TENDB_LIVE_BROWSER !== '1')(
  'uploads through the button that opens a hidden input, over the lane tool in the pinned browser',
  async () => {
    const dataDir = loadDataDirEnv(process.env) ?? defaultDataDir();
    const exe = await ensurePinned(join(dataDir, 'live-tests'), BROWSER_PIN, {
      download: downloadFile,
      extract: extractZipWithTar,
    });
    const dir = tempDir('lane-upload-live');
    const child = spawn(process.execPath, ['-e', SERVER], {
      env: { PAGE, PATH: process.env['PATH'] ?? '' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const port = await new Promise<number>((resolve, reject) => {
      child.once('error', reject);
      child.stdout.once('data', (chunk: Buffer) => {
        resolve(Number(chunk.toString().trim()));
      });
    });
    const own = (await systemProcessTable()).find((row) => row.pid === child.pid);
    if (own === undefined) throw new Error('the server child is not in the process table');
    // The real path: macOS's TMPDIR sits under /var, a link to /private/var, and the file check
    // compares each upload's real path with the copy.
    const copy = join(realpathSync.native(dir.path), 'copy');
    const ledgerRoot = join(dir.path, 'ledgers');
    mkdirSync(copy);
    mkdirSync(ledgerRoot);
    writeFileSync(join(copy, 'fixture.txt'), 'the bytes');
    writeFileSync(join(dir.path, 'outside.txt'), 'not yours');

    const sweep = createLedgerSweep(ledgerRoot, { table: systemProcessTable });
    const home = process.env['HOME'] ?? '';
    const browsers = createLaneBrowsers({
      dataDir: join(dir.path, 'data'),
      ledgers: { sweep, root: ledgerRoot },
      processes: { table: systemProcessTable },
      launches: createBrowserLaunches(),
      build: { ready: () => Promise.resolve(exe), fetching: () => false },
      launch: launchPlaywrightDriver,
      readers: systemPortReaders(home, process.env, systemProcessTable, systemClock),
      daemonPort: () => null,
      clock: systemClock,
      logger: silentLogger,
    });
    const session = {
      sessionId: mintId('Session'),
      projectId: mintId('Project'),
      taskId: mintId('Task'),
      workstreamId: mintId('Workstream'),
      copy,
      tempDir: copy,
      fileAccess: {
        checkout: copy,
        home,
        protectedReads: [],
        readList: [],
        configDir: copy,
        providerSessionId: null,
        sandboxTemp: { roots: [], own: copy },
      },
      registeredCheckouts: [],
      loopback: true,
      docker: false,
      builderApp: null,
      runtimeApp: null,
      copySignIn: null,
      members: () => [{ pid: own.pid, startedAt: own.startedAt, pgid: own.pgid }],
    };
    const store = createTestStore(() => new Date());
    const tools = browserTools({
      state: createStateStore(store.store, createEventBus()),
      dataDir: join(dir.path, 'data'),
      laneBrowser: { browsers, sessionOf: () => session },
      pictures: undefined,
      sessionId: session.sessionId,
      signal: undefined,
    });

    /** One tool call: the refusal's words, or the page's snapshot and notes. */
    const run = async (name: string, input: unknown) => {
      const tool = tools.find((t) => t.name === name);
      if (tool === undefined) throw new Error(`${name} is not offered`);
      const answer = await tool.run(input);
      if (typeof answer === 'string') return { snapshot: '', notes: answer };
      const page = BrowserAnswer.parse(answer);
      return { snapshot: page.snapshot ?? '', notes: page.notes.join('\n') };
    };
    const refOf = (snapshot: string, label: string): string => {
      const ref = new RegExp(`"${label}"[^\\n]*?\\[ref=(\\w+)\\]`).exec(snapshot)?.[1];
      if (ref === undefined) throw new Error(`no ref for ${label} in ${snapshot}`);
      return ref;
    };
    const through = (snapshot: string, label: string, paths = ['fixture.txt']) =>
      run('browser_upload', { ref: refOf(snapshot, label), paths, via: 'chooser' });
    const got = async (): Promise<string> =>
      (await fetch(`http://127.0.0.1:${String(port)}/got`)).text();
    const received = (...inputs: string[]) =>
      JSON.stringify(inputs.map((id) => ({ to: `/got/${id}/fixture.txt`, body: 'the bytes' })));
    const arrives = (...inputs: string[]) =>
      waitForAsync(async () => (await got()) === received(...inputs));

    try {
      const url = `http://127.0.0.1:${String(port)}/`;
      const opened = await run('browser_open', { url });
      // Without `via` the button is not clicked, and a refused file opens no chooser.
      const plain = await run('browser_upload', {
        ref: refOf(opened.snapshot, 'Upload Files'),
        paths: ['fixture.txt'],
      });
      expect(plain.notes).toContain('not an HTMLInputElement');
      const denied = await through(plain.snapshot, 'Upload Files', ['../outside.txt']);
      expect(denied.notes).toContain('nothing was uploaded');
      expect(await got()).toBe(received());

      const sent = await through(plain.snapshot, 'Upload Files');
      expect(sent.notes).not.toContain('nothing was uploaded');
      await arrives('hidden');
      const after = await run('browser_snapshot', {});
      await run('browser_upload', {
        ref: refOf(after.snapshot, 'Direct'),
        paths: ['fixture.txt'],
      });
      await arrives('hidden', 'direct');

      // A control with no chooser uploads nothing, and the page is owed one until it loads again.
      const none = await through((await run('browser_snapshot', {})).snapshot, 'Delete draft');
      expect(none.notes).toContain('no file chooser opened');
      expect((await through(none.snapshot, 'Upload Files')).notes).toContain('browser_open');
      expect(await got()).toBe(received('hidden', 'direct'));
      await through((await run('browser_open', { url })).snapshot, 'Upload Files');
      await arrives('hidden', 'direct', 'hidden');
    } finally {
      await browsers.close();
      sweep.stop();
      store.close();
      child.kill();
      dir.cleanup();
    }
  },
  15 * 60_000,
);
