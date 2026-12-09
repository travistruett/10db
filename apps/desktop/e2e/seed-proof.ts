import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, type APIRequestContext } from '@playwright/test';
import { z } from 'zod';
import { daemonUrl } from './daemon-url';
import { E2E_DATA } from './paths';
import { auth } from './shape-project';

// The e2e daemon runs no browser, so no real run takes the picture a proof needs: a project's run is left as one
// that proved a draft of `10db.json` that changes nothing, so a pass can run its app from it. A run whose branch changes
// more than the file leaves a pass waiting on the commit; the next proof of the file alone lets the pass pick
// its app up once the project is next read.

const Run = z.looseObject({ state: z.string() });
const IN_FLIGHT = new Set(['noticing', 'proving', 'repairing']);
const ONE_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** Waits for the project's run (made when the project was) to end, then leaves it proved, with no Inbox item. */
export async function seedProof(
  request: APIRequestContext,
  projectId: string,
  branchChanges: string[] = ['10db.json'],
): Promise<void> {
  await expect
    .poll(
      async () => {
        const res = await request.get(`${daemonUrl}/projects/${projectId}/onboarding`, {
          headers: auth,
          maxRetries: 2,
        });
        return res.ok() ? IN_FLIGHT.has(Run.parse(await res.json()).state) : false;
      },
      { message: "the project's run ends", timeout: 180_000 },
    )
    .toBe(false);
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-onboarding-proof.ts',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({
        projectId,
        pictureBase64: ONE_PIXEL.toString('base64'),
        draft: {},
        card: false,
        branchChanges,
      }),
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
  );
}
