import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, rmSync } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { InvalidError } from '@10db/contracts';
import { partPath } from './kept-file';

const MIB = 1024 * 1024;

export interface ReceivedPart {
  /** The temporary file in the store's directory, for `settleKept` to place or remove. */
  readonly partPath: string;
  readonly sha256: string;
  readonly size: number;
}

/**
 * Writes a request body to a temporary file in `dir`, hashing and counting it as it goes, so the body is
 * never held whole in memory. Past `maxBytes` the copy stops and the part is removed; on any failure no
 * part is left behind.
 */
export async function receiveToPart(
  dir: string,
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<ReceivedPart> {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = partPath(dir);
  const hash = createHash('sha256');
  let size = 0;
  const counted = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > maxBytes) {
        done(
          new InvalidError(
            `The file is over the limit of ${String(maxBytes / MIB)} MB; nothing was kept`,
          ),
        );
        return;
      }
      hash.update(chunk);
      done(null, chunk);
    },
  });
  try {
    await pipeline(
      Readable.fromWeb(body),
      counted,
      createWriteStream(path, { flags: 'wx', mode: 0o600 }),
    );
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  }
  return { partPath: path, sha256: hash.digest('hex'), size };
}
