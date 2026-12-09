import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { OnboardingState, ProjectId } from '@10db/contracts';
import { createStore, getProject, openDatabase } from '@10db/db';
import { z } from 'zod';
import { flagCard, onboardingCardInput } from '../src/inbox';
import { readRecord, runDto, writeRecord } from '../src/onboarding';

/**
 * Leaves a project's onboarding run as one that proved its app, with a picture and its Inbox item, for the
 * end-to-end flow: the e2e daemon runs no browser, so no real run takes a picture. The run is the one the
 * daemon already made for the project, with its state, proof and picture set, written straight into the
 * database file of a daemon that is idle.
 * Usage: seed-onboarding-proof.ts <database> <json>
 */
const Seed = z.object({ projectId: ProjectId, pictureBase64: z.string() });

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-onboarding-proof.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));

const db = openDatabase(databasePath);
const store = createStore(db, () => new Date());
const record = readRecord(db, seed.projectId);
if (record === null) throw new Error('the project has no onboarding run to prove');
const at = new Date().toISOString();
const proved = {
  ...record,
  state: OnboardingState.Proved,
  endedAt: at,
  failure: null,
  wait: null,
  proof: {
    at,
    sha: record.sha ?? '0000000',
    copyName: 'amber-fox',
    route: '/',
    elapsedMs: 9_000,
    worked: {
      app: '`make up`, its own port per copy',
      signIn: 'No sign-in needed: the first page loads as it is',
      copies: 'Their own port; removed by `make copy-teardown`',
      pages: '1 found: the home page',
      cleanUp: 'Nothing left after teardown',
    },
  },
};
const picture = join(dirname(databasePath), 'onboarding', seed.projectId, 'proof.png');
mkdirSync(dirname(picture), { recursive: true });
writeFileSync(picture, Buffer.from(seed.pictureBase64, 'base64'), { mode: 0o600 });
store.write((ctx) => {
  writeRecord(ctx, proved);
  const input = onboardingCardInput(
    runDto(proved, new Date()),
    getProject(db, seed.projectId).name,
  );
  if (input !== null) flagCard(ctx, input);
});
