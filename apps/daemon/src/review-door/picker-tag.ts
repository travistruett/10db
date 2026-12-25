import { Transform } from 'node:stream';

// The picker's script tag (spec "3.4 The preview adapter"): which nonce a page's policies need for it, and a
// stream that writes the tag right after the page's `<head>` tag, in bytes the app sent and never parsed.

/** How much of a page's start the stream holds while it looks for `<head>`. */
const HOLD_BYTES = 32 * 1024;
/** What a nonce may hold; anything else is not written into a tag. */
const NONCE = /^[A-Za-z0-9+/_=-]+$/;
const HEAD_OPEN = /<head[\s>]/i;
/** Longer than the part of `<head` and its next character that a chunk can end in. */
const HEAD_OPEN_LENGTH = 6;
const PICKER_SRC = '/__10db/picker.js';

/** Whether a source allows any script of `origin`: `'self'`, `*`, its scheme, or its host. */
function allowsOrigin(source: string, origin: URL): boolean {
  if (source === "'self'" || source === '*' || source === origin.protocol) return true;
  // A browser lets an `http:` source load over https too.
  if (source === 'http:' && origin.protocol === 'https:') return true;
  // A source with a path allows only what is under it, so it is not read as allowing the picker.
  const match = /^(?:(https?):\/\/)?(\*\.)?([a-z0-9.-]+)(?::(\d+|\*))?\/?$/.exec(source);
  if (match === null) return false;
  const [, scheme, wildcard, host = '', port] = match;
  if (scheme === 'https' && origin.protocol !== 'https:') return false;
  if (port !== undefined && port !== '*' && port !== (origin.port || '443')) return false;
  return wildcard === undefined ? origin.hostname === host : origin.hostname.endsWith(`.${host}`);
}

/** One policy's answer: `''` needs no nonce, a nonce, or null when the policy forbids the script. */
function nonceOfPolicy(policy: string, origin: URL): string | null {
  let element: string[] | null = null;
  let script: string[] | null = null;
  let fallback: string[] | null = null;
  for (const directive of policy.split(';')) {
    const [name = '', ...sources] = directive.trim().split(/\s+/);
    const lower = name.toLowerCase();
    // A browser takes a directive's first occurrence, and `script-src-elem` rules script elements first.
    if (lower === 'script-src-elem' && element === null) element = sources;
    if (lower === 'script-src' && script === null) script = sources;
    if (lower === 'default-src' && fallback === null) fallback = sources;
  }
  const effective = element ?? script ?? fallback;
  if (effective === null) return '';
  const lowered = effective.map((source) => source.toLowerCase());
  if (
    !lowered.includes("'strict-dynamic'") &&
    lowered.some((source) => allowsOrigin(source, origin))
  )
    return '';
  for (const source of effective) {
    if (source.toLowerCase().startsWith("'nonce-") && source.endsWith("'") && source.length > 8)
      return source.slice("'nonce-".length, -1);
  }
  return null;
}

/**
 * The nonce a script needs under `csp`, every `Content-Security-Policy` value of the answer: each value
 * holds policies split at its commas, and each must allow the script. `''` when a same-origin script runs
 * without one, null when a policy allows neither or the policies name different nonces. `appOrigin`
 * is the https origin the page is served from.
 */
export function pickerNonce(csp: readonly string[], appOrigin: string): string | null {
  const origin = new URL(appOrigin);
  let nonce = '';
  for (const value of csp) {
    for (const policy of value.split(',')) {
      const next = nonceOfPolicy(policy, origin);
      if (next === null) return null;
      if (next === '') continue;
      if (!NONCE.test(next)) return null;
      if (nonce !== '' && nonce !== next) return null;
      nonce = next;
    }
  }
  return nonce;
}

/** A stream that puts the picker's tag after the first `<head>` tag, and passes every other byte as it came. */
export function pickerTagStream(nonce: string): Transform {
  const attribute = nonce !== '' && NONCE.test(nonce) ? ` nonce="${nonce}"` : '';
  const tag = Buffer.from(`<script src="${PICKER_SRC}"${attribute}></script>`);
  let held: Buffer[] = [];
  let heldBytes = 0;
  let passing = false;
  // The last bytes already searched, so a match split between chunks is found without joining the chunks.
  let tail = '';
  // Where a `<head` was found, while its closing `>` has not come.
  let headAt = -1;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      if (passing) {
        done(null, chunk);
        return;
      }
      // latin1 maps a byte to one character, so an index into the text is an index into the bytes.
      const text = tail + chunk.toString('latin1');
      const base = heldBytes - tail.length;
      held.push(chunk);
      heldBytes += chunk.length;
      tail = text.slice(-HEAD_OPEN_LENGTH);
      if (headAt < 0) {
        const open = HEAD_OPEN.exec(text);
        if (open !== null && base + open.index < HOLD_BYTES) headAt = base + open.index;
      }
      const close = headAt < 0 ? -1 : text.indexOf('>', Math.max(0, headAt - base));
      if (close >= 0) {
        const at = base + close + 1;
        const all = Buffer.concat(held);
        passing = true;
        held = [];
        done(null, Buffer.concat([all.subarray(0, at), tag, all.subarray(at)]));
        return;
      }
      if (heldBytes > HOLD_BYTES) {
        const all = Buffer.concat(held);
        passing = true;
        held = [];
        done(null, all);
        return;
      }
      done();
    },
    flush(done) {
      done(null, Buffer.concat(held));
    },
  });
}
