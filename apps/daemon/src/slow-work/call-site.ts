/** `at name (path:line:col)` or `at path:line:col`, as V8 prints a frame. */
const FRAME = /^\s*at (?:(.+?) \()?(.*?):(\d+):\d+\)?$/;

/**
 * Where the code runs that is `depth` frames above the function calling this (0 is that function, 1 its
 * caller), as `name file.ts:line`; with `frames` above one, the callers after it follow, joined by
 * ` < `. It names what set a callback, since a callback made inline has no name of its own.
 */
export function callSite(depth: number, frames = 1): string {
  const holder = new Error();
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = depth + frames + 1;
  try {
    Error.captureStackTrace(holder, callSite);
  } finally {
    Error.stackTraceLimit = limit;
  }
  const lines = (holder.stack ?? '').split('\n').slice(1 + depth, 1 + depth + frames);
  const named = lines.flatMap((line) => {
    const match = FRAME.exec(line);
    if (match === null) return [];
    const [, name, path = '', row = ''] = match;
    const file = path.slice(path.lastIndexOf('/') + 1);
    return [`${name === undefined ? '' : `${name} `}${file}:${row}`];
  });
  return named.length === 0 ? 'unknown' : named.join(' < ');
}
