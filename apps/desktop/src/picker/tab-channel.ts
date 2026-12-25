// The browser build's only line out: one same-origin `fetch` that posts every pick at Send. The page that
// serves the script writes the config in a prefix; nothing here is trusted by whoever receives the post.

import type { PagePickInput } from '@10db/contracts';

export interface TabConfig {
  /** `device` posts a `PagePickBatch` from the builder's own device; `guest` posts the picks with a version. */
  readonly mode: 'device' | 'guest';
  readonly sendLabel: string;
  readonly limit: number;
  /** A path on the page's own origin, starting with one `/`. */
  readonly path: string;
}

const V = 1;

/** Posts the picks as one body; rejects with a sentence the picker shows when the server refuses. */
export async function postPicks(tab: TabConfig, picks: PagePickInput[]): Promise<void> {
  let response: Response;
  try {
    response = await fetch(tab.path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ v: V, picks }),
    });
  } catch {
    throw new Error('Could not reach the server; your picks are still here');
  }
  if (!response.ok)
    throw new Error(
      `The server refused the picks (${String(response.status)}); they are still here`,
    );
}
