import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import {
  isShapeImage,
  ShapeFileKind,
  shapeFileKind,
  TASK_MESSAGE_PICTURES_MAX,
} from '@10db/contracts';
import { refuseMislabelledBytes, safeFileName } from './file-check';
import { readImageSize } from './image-check';
import type { PastedFile } from './intake';
import { STRICTEST_LIMITS } from './picture-limits';

// A pasted picture too big to go as an image block reaches an agent only as a path, which it may not be
// able to read. It is shrunk before it is kept, so every later check and budget reads what is sent. The
// caps are the strictest account's, since a conversation can change accounts after the picture is kept.

export interface Rendering {
  readonly format: 'png' | 'jpeg';
  /** The longest side to shrink to, or null to keep the size. */
  readonly side: number | null;
  /** A JPEG's quality, 1 to 100, or null for the default. */
  readonly quality: number | null;
}

/** Writes the picture at `from` to `to` as `as`; rejects when it can't. */
export type ResizePicture = (from: string, to: string, as: Rendering) => Promise<void>;

const SIPS = '/usr/bin/sips';
const SIPS_TIMEOUT_MS = 20_000;

const sipsResize: ResizePicture = (from, to, as) =>
  new Promise((resolve, reject) => {
    const args = [
      ...['-s', 'format', as.format],
      ...(as.quality === null ? [] : ['-s', 'formatOptions', String(as.quality)]),
      // `-Z` also enlarges, so it is passed only when the picture is over `side`.
      ...(as.side === null ? [] : ['-Z', String(as.side)]),
      from,
      ...['--out', to],
    ];
    execFile(SIPS, args, { timeout: SIPS_TIMEOUT_MS }, (error) => {
      if (error === null) resolve();
      else reject(error instanceof Error ? error : new Error('sips failed'));
    });
  });

const JPEG_QUALITY = 80;
/** The longest sides tried as a JPEG, largest first, once the picture's own format is still too big. */
const JPEG_SIDES = [STRICTEST_LIMITS.imageMaxSide, 2000, 1568];

/** The picture shrunk to fit, or as it was when it fits already or can't be shrunk. */
async function fitPicture(
  picture: PastedFile,
  maxBytes: number,
  resize: ResizePicture,
): Promise<PastedFile> {
  const name = safeFileName(picture.name);
  const kind = shapeFileKind(name);
  const size = readImageSize(picture.bytes);
  if (kind === null || !isShapeImage(kind) || size === null) return picture;
  const longest = Math.max(size.width, size.height);
  const maxSide = STRICTEST_LIMITS.imageMaxSide;
  if (longest <= maxSide && picture.bytes.length <= maxBytes) return picture;
  const dir = await mkdtemp(join(tmpdir(), '10db-picture-'));
  try {
    // A mislabelled file is left as it is, for the intake to refuse.
    refuseMislabelledBytes(name, kind, picture.bytes);
    const from = join(dir, `from${extname(name)}`);
    await writeFile(from, picture.bytes);
    // The format the picture is in, when `sips` writes it: it writes no WebP.
    const own =
      kind === ShapeFileKind.Jpeg ? 'jpeg' : kind === ShapeFileKind.Png ? 'png' : undefined;
    const rungs = [
      { format: own ?? 'png', side: maxSide, quality: null },
      ...JPEG_SIDES.map((side) => ({ format: 'jpeg', side, quality: JPEG_QUALITY }) as const),
    ] as const;
    for (const [at, rung] of rungs.entries()) {
      const to = join(dir, `${String(at)}.${rung.format}`);
      await resize(from, to, { ...rung, side: longest > rung.side ? rung.side : null });
      const bytes = new Uint8Array(await readFile(to));
      const made = readImageSize(bytes);
      if (made === null || Math.max(made.width, made.height) > maxSide || bytes.length > maxBytes)
        continue;
      if (rung.format === own) return { name: picture.name, bytes };
      const stem = name.slice(0, -extname(name).length);
      return { name: `${stem}.${rung.format === 'jpeg' ? 'jpg' : 'png'}`, bytes };
    }
    return picture;
  } catch {
    // It stays as it was: the intake refuses it, or the message says it was not given to the agent.
    return picture;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * A message's pictures, each small enough to go as an image on any account, together with the others.
 * One at a time: a resize takes a core.
 */
export async function fitPictures(
  pictures: readonly PastedFile[],
  resize: ResizePicture = sipsResize,
): Promise<PastedFile[]> {
  // More than a message carries is refused by the intake, so none is worth resizing.
  if (pictures.length > TASK_MESSAGE_PICTURES_MAX) return [...pictures];
  const maxBytes = Math.min(
    STRICTEST_LIMITS.imageMaxBytes,
    Math.floor(STRICTEST_LIMITS.messageMaxBytes / Math.max(1, pictures.length)),
  );
  const fitted: PastedFile[] = [];
  for (const picture of pictures) fitted.push(await fitPicture(picture, maxBytes, resize));
  return fitted;
}
