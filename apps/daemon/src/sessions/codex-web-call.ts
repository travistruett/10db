import { z } from 'zod';
import type { GuardCall } from './codex-guard';

/**
 * The tool names Codex's `PreToolUse` hook has sent for its web tool (`web__run` to a code-mode script,
 * `webrun` on the hook's wire).
 */
const WEB_TOOL_NAMES: ReadonlySet<string> = new Set(['webrun', 'web.run', 'web__run']);

export const isCodexWebTool = (toolName: string): boolean => WEB_TOOL_NAMES.has(toolName);

const Page = z.strictObject({
  ref_id: z.string().min(1),
  lineno: z.number().optional(),
  pageno: z.number().optional(),
  pattern: z.string().optional(),
  id: z.number().optional(),
});
const Query = z.strictObject({
  q: z.string(),
  domains: z.array(z.string()).optional(),
  recency: z.number().optional(),
});

/**
 * The commands of Codex's web tool 10db reads: a page opened, found in, clicked into or screenshotted, and
 * the three searches. Any other key (finance, sports, weather, time) is a command 10db does not read, so the
 * call is refused.
 */
const WebRunInput = z.strictObject({
  open: z.array(Page).optional(),
  find: z.array(Page).optional(),
  click: z.array(Page).optional(),
  screenshot: z.array(Page).optional(),
  search_query: z.array(Query).optional(),
  image_query: z.array(Query).optional(),
  literature_search_query: z.array(Query).optional(),
  response_length: z.enum(['short', 'medium', 'long']).optional(),
});

/** A reference id Codex gave a page it already showed, such as `turn0search1`; it names no new address. */
const OPAQUE_REF = /^turn\d+[a-z_]+\d+$/i;

/**
 * A web call as the calls Claude's web tools would make: each page's address a `WebFetch` and each query a
 * `WebSearch`, so the session's own judge reads them. A reference to a page already shown is no new address
 * and adds no call; a reference that is not one reads as an address, which the judge refuses if it is not a
 * public https page. `null` is input 10db cannot read, or a call that names no page and no query.
 */
export function codexWebCalls(toolInput: unknown): readonly GuardCall[] | null {
  const parsed = WebRunInput.safeParse(toolInput ?? {});
  if (!parsed.success) return null;
  const { open, find, click, screenshot, search_query, image_query, literature_search_query } =
    parsed.data;
  const named = [open, find, click, screenshot, search_query, image_query, literature_search_query];
  if (named.every((list) => list === undefined || list.length === 0)) return null;
  const calls: GuardCall[] = [];
  for (const page of [...(open ?? []), ...(find ?? []), ...(click ?? []), ...(screenshot ?? [])]) {
    if (OPAQUE_REF.test(page.ref_id)) continue;
    calls.push({ toolName: 'WebFetch', input: { url: page.ref_id }, hunk: null });
  }
  for (const search of [
    ...(search_query ?? []),
    ...(image_query ?? []),
    ...(literature_search_query ?? []),
  ])
    calls.push({ toolName: 'WebSearch', input: { query: search.q }, hunk: null });
  return calls;
}
