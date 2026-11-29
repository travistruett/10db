import { REVIEW_V } from '@10db/contracts';
import type { z } from 'zod';

// Reading a JSON body: the content type, a cap on the bytes actually read (not on `Content-Length`), the
// version, then zod.

export type BodyRefusal = 'content_type' | 'too_large' | 'malformed' | 'version';

export type BodyResult<T> = { ok: true; value: T } | { ok: false; reason: BodyRefusal };

function isJson(headers: Headers): boolean {
  const type = (headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  return type === 'application/json';
}

async function readCapped(request: Request, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > maxBytes) return null;
  if (request.body === null) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const read: ReadableStreamReadResult<unknown> = await reader.read();
    if (read.done) break;
    const value = read.value;
    if (!(value instanceof Uint8Array)) {
      await reader.cancel();
      return null;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

export async function readJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>,
  maxBytes: number,
): Promise<BodyResult<T>> {
  if (!isJson(request.headers)) return { ok: false, reason: 'content_type' };
  const bytes = await readCapped(request, maxBytes);
  if (bytes === null) return { ok: false, reason: 'too_large' };
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (typeof value === 'object' && value !== null && 'v' in value && value.v !== REVIEW_V) {
    return { ok: false, reason: 'version' };
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: 'malformed' };
}

export function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
}

export function refusal(
  status: number,
  error: string,
  headers: Record<string, string> = {},
): Response {
  return json(status, { v: REVIEW_V, error }, headers);
}
