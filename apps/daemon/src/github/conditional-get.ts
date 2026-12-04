/**
 * A REST read that GitHub answers only when something changed: it sends back the ETag of the last
 * answer, and a 304 costs nothing of the rate limit. The answers are kept in memory.
 */
import type { GhCall, GhExec, GhOutput } from './gh';

/** How many paths keep their last answer; the one read longest ago goes first. */
const KEPT = 200;
const STATUS_LINE = /^HTTP\/[\d.]+ (\d{3})/;
const HEADERS_END = /\r?\n\r?\n/;
const ETAG = /^etag:\s*(.+?)\s*$/im;

export interface RestRead {
  /** The path after the API's root, as `gh api` takes it. */
  readonly path: string;
  /** The media type to ask for, when GitHub's default is not wanted. */
  readonly accept?: string;
}

/** Answers as `gh api <path>` would: `stdout` is the body, the kept one when GitHub answers 304. */
export type ConditionalGet = (read: RestRead, call: GhCall) => Promise<GhOutput>;

export function createConditionalGet(exec: GhExec): ConditionalGet {
  const kept = new Map<string, { readonly etag: string; readonly body: string }>();
  return async ({ path, accept }, call) => {
    const key = `${accept ?? ''} ${path}`;
    const last = kept.get(key);
    const out = await exec(
      [
        'api',
        '-i',
        ...(accept === undefined ? [] : ['-H', `Accept: ${accept}`]),
        ...(last === undefined ? [] : ['-H', `If-None-Match: ${last.etag}`]),
        path,
      ],
      call,
    );
    const status = STATUS_LINE.exec(out.stdout)?.[1];
    // No response at all (no network, signed out before asking): gh's own words stand.
    if (status === undefined) return out;
    const end = HEADERS_END.exec(out.stdout);
    const headers = end === null ? out.stdout : out.stdout.slice(0, end.index);
    const body = end === null ? '' : out.stdout.slice(end.index + end[0].length);
    // gh exits with an error for a 304, which is the answer asked for.
    if (status === '304' && last !== undefined) {
      kept.delete(key);
      kept.set(key, last);
      return { exitCode: 0, stdout: last.body, stderr: '' };
    }
    const etag = ETAG.exec(headers)?.[1];
    kept.delete(key);
    if (out.exitCode === 0 && etag !== undefined) {
      kept.set(key, { etag, body });
      const oldest = kept.keys().next().value;
      if (kept.size > KEPT && oldest !== undefined) kept.delete(oldest);
    }
    return { ...out, stdout: body };
  };
}
