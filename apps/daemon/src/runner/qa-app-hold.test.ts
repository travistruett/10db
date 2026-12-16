import { AppUrl } from '@10db/contracts';
import { patchPassCopy } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { openPassWorld, type PassWorld } from '../../test/pass-world';
import { holdQaApp, qaAsksRuntime } from './qa-app-hold';

let w: PassWorld | null = null;
afterEach(() => {
  w?.close();
  w = null;
});

const START = 'echo http://127.0.0.1:9999';
const PASS_APP = 'http://127.0.0.1:4555';

// Value: protects=a pass QA step reaches the pass's own app; fails_when=the runner skips the hold, or the hold
// starts a second app or carries no ledger; why_new=core: what a lane may reach (permissions); no_claim=a live
// lsof reading, a browser session, or the daemon's wiring of the pass ledger.
it("holds the pass's running app for its QA step, with that app's ledger, and starts no other", async () => {
  w = await openPassWorld({
    project: {
      copiesRunApp: true,
      appStartCommand: START,
      devLoginCommand: null,
      sandboxLoopback: true,
    },
  });
  const { h, opened } = w;
  const passId = opened.pass.id;
  h.state.write((c) => patchPassCopy(c, passId, { appUrl: AppUrl.parse(PASS_APP) }));
  const ran: string[] = [];
  const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), {
    onGate: (request) => ran.push(request.command),
    passLedger: (id) => (id === passId ? '/ledgers/pass' : null),
  });

  expect(
    qaAsksRuntime(h.state.db, { projectId: h.project.id, batchId: opened.batch.id, passId }),
  ).toBe(true);
  const held = await holdQaApp(
    runtime,
    w.settings.id,
    w.runOf(w.settings),
    new AbortController().signal,
  );

  expect(held).toMatchObject({
    kind: 'held',
    app: { port: 4555, ledgerPath: '/ledgers/pass' },
    lease: { appUrl: PASS_APP },
  });
  expect(ran).not.toContain(START);
});
