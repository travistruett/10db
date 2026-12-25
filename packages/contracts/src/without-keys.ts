import { z } from 'zod';

// What of an address or a hook may be shown where a key must not be: the parts that carry one are left out, and
// text that can't be read is left out whole.

/** Stands where a value was left out. */
export const HIDDEN_VALUE = '(hidden)';

/** An address without what can carry a key: its user, its query and its fragment. */
export function addressWithoutKeys(address: string): string {
  if (!URL.canParse(address)) return HIDDEN_VALUE;
  const { origin, protocol, host, pathname } = new URL(address);
  return `${origin === 'null' ? `${protocol}//${host}` : origin}${pathname}`;
}

const HookObject = z.record(z.string(), z.unknown());

function objectOf(json: string): Record<string, unknown> | null {
  try {
    return HookObject.safeParse(JSON.parse(json)).data ?? null;
  } catch {
    return null;
  }
}

/** A hook as `HookReview.shown` spells it, with its headers' names and no value, and its address without keys. */
export function hookWithoutKeys(shown: string): string {
  const hook = objectOf(shown);
  if (hook === null) return HIDDEN_VALUE;
  if (hook['headers'] === undefined && hook['url'] === undefined) return shown;
  const headers = HookObject.safeParse(hook['headers']);
  return JSON.stringify({
    ...hook,
    ...(hook['headers'] === undefined
      ? {}
      : {
          headers: headers.success
            ? Object.fromEntries(Object.keys(headers.data).map((name) => [name, HIDDEN_VALUE]))
            : HIDDEN_VALUE,
        }),
    ...(hook['url'] === undefined
      ? {}
      : { url: typeof hook['url'] === 'string' ? addressWithoutKeys(hook['url']) : HIDDEN_VALUE }),
  });
}
