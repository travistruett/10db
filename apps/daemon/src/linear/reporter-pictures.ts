import { readFile } from 'node:fs/promises';
import { LinearEventKind, LinearPostState, type LinearPostDto, type TaskId } from '@10db/contracts';
import { getTask, listLinearPosts, type DbReader } from '@10db/db';
import { z } from 'zod';
import {
  MAX_POSTED_IMAGES,
  imagePath,
  noteLines,
  pageScreensOf,
  pictureNotes,
  picturePlan,
  postedImages,
  showsAChange,
  taskNotes,
  type PostedImage,
} from '../delivery';
import type { PicturesOutlook } from '../pictures';
import { LOCAL_LANDING } from './reporter-events';

// A finished task's before and after pictures go into its `ended` comment on the Linear issue (its
// `pr_merged` comment when the `ended` one carried none), the pairs its pull request and Slack show. 10db
// sends the bytes itself, to an address Linear signed: one it asked for through the sign-in that writes the
// comment, or, for an account whose Linear sign-in only its agent holds, one the agent asked for with the file
// 10db named (`reporter-agent-upload.ts`). The agent hands over words only, and never sees a picture.
// A task that took none says so once, with the reason, and never points at a pull request, which a project
// that commits directly has none of.

/** The most pictures one comment carries; the rest are left in 10db. */
export const MAX_LINEAR_PICTURES = MAX_POSTED_IMAGES;

/** One picture to upload: its file, the name it is uploaded as and what it shows. */
export type ReporterPicture = Pick<PostedImage, 'file' | 'name' | 'label'>;

/**
 * The task's images its stored verdict says changed (a changed route's one composite, else its before and after;
 * a route with no before, its replayed story's GIF alone), at most `MAX_LINEAR_PICTURES`; how many did not fit;
 * the lines that name the routes not pictured (looked the same, no before, still loading) and what QA said in
 * place of a story; and whether the task has an after at all.
 */
export function reporterPictures(
  db: DbReader,
  taskId: TaskId,
): {
  readonly pictures: ReporterPicture[];
  readonly more: number;
  readonly hasAfter: boolean;
  readonly notes: readonly string[];
} {
  const pages = [pageScreensOf(db, getTask(db, taskId))];
  const plan = picturePlan(pages);
  const found = pictureNotes(pages);
  const all = postedImages(plan.filter(showsAChange));
  return {
    pictures: all.slice(0, MAX_LINEAR_PICTURES),
    more: Math.max(0, all.length - MAX_LINEAR_PICTURES),
    // An after that shows nothing to post was still taken.
    hasAfter:
      plan.some((pair) => pair.after !== null || pair.composite !== null) ||
      found.same.length > 0 ||
      (found.unchanged?.length ?? 0) > 0,
    notes: noteLines(taskNotes(pages, found)),
  };
}

/** Google Cloud Storage, where Linear's signed upload URLs point. */
const UPLOAD_HOST = 'storage.googleapis.com';
const UPLOAD_BUCKET_PREFIX = '/linear-uploads';
/** The account that signs Linear's upload URLs; storage refuses a URL it did not sign. */
const LINEAR_SIGNER = 'linear-server@linear-1.iam.gserviceaccount.com/';

/**
 * Whether a URL is one Linear signed for an upload: https on Linear's storage bucket, signed by Linear's own
 * account. A picture is never sent anywhere else.
 */
export function isLinearUploadUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  // Each signing parameter appears exactly once, so storage can't read a different one than this check did.
  const one = (name: string): string | null => {
    const values = url.searchParams.getAll(name);
    return values.length === 1 ? (values[0] ?? null) : null;
  };
  return (
    url.protocol === 'https:' &&
    url.host === UPLOAD_HOST &&
    url.username === '' &&
    url.password === '' &&
    url.pathname.startsWith(UPLOAD_BUCKET_PREFIX) &&
    one('X-Goog-Algorithm') !== null &&
    one('X-Goog-Signature') !== null &&
    (one('X-Goog-Credential') ?? '').startsWith(LINEAR_SIGNER)
  );
}

/** The headers Linear signs or sets on an upload; any other header is dropped. */
const UPLOAD_HEADERS: ReadonlySet<string> = new Set([
  'content-type',
  'cache-control',
  'content-disposition',
]);

const uploadHeaders = (headers: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(headers).filter(([name]) => {
      const lower = name.toLowerCase();
      return UPLOAD_HEADERS.has(lower) || lower.startsWith('x-goog-');
    }),
  );

export class LinearUploadError extends Error {
  override readonly name = 'LinearUploadError';
}

const UPLOAD_TIMEOUT_MS = 30_000;

/** What Linear's `prepare_file_upload` answers, read from its text: where to send the file and how to show it. */
const PreparedUpload = z.object({
  uploadRequest: z.object({
    url: z.string(),
    headers: z.union([
      z.record(z.string(), z.string()),
      z
        .array(z.object({ key: z.string(), value: z.string() }))
        .transform((pairs) => Object.fromEntries(pairs.map((p) => [p.key, p.value]))),
    ]),
  }),
  markdown: z.string().optional(),
  assetUrl: z.string().optional(),
});

/** The signed upload and the markdown that shows the file once it is sent. */
export interface PreparedPicture {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly markdown: string;
  readonly assetUrl: string | null;
}

/** A picture's content type follows its file name: a replayed story is a GIF, every other picture a PNG. */
export function pictureContentType(filename: string): string {
  return filename.endsWith('.gif') ? 'image/gif' : 'image/png';
}

/** Reads `prepare_file_upload`'s answer; throws a `LinearUploadError` naming what is missing. */
export function parsePreparedPicture(text: string, name: string): PreparedPicture {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new LinearUploadError("Linear's answer to the upload request was not JSON.");
  }
  const parsed = PreparedUpload.safeParse(json);
  if (!parsed.success)
    throw new LinearUploadError("Linear's answer to the upload request has no upload address.");
  const { uploadRequest, markdown, assetUrl } = parsed.data;
  const shown = markdown ?? (assetUrl === undefined ? null : `![${name}](${assetUrl})`);
  if (shown === null)
    throw new LinearUploadError("Linear's answer to the upload request has no picture address.");
  return {
    url: uploadRequest.url,
    headers: uploadRequest.headers,
    markdown: shown,
    assetUrl: assetUrl ?? null,
  };
}

/** Linear's way to prepare an upload, from the sign-in 10db writes comments with. */
export interface PictureUploader {
  preparePicture(input: {
    readonly filename: string;
    readonly size: number;
  }): Promise<PreparedPicture>;
}

/** Sends a picture's bytes to a signed upload URL, the signed headers exactly as Linear returned them. */
export async function sendPicture(
  prepared: PreparedPicture,
  bytes: Uint8Array,
  send: typeof fetch,
): Promise<void> {
  if (!isLinearUploadUrl(prepared.url))
    throw new LinearUploadError('Linear gave an upload address it did not sign.');
  let response: Response;
  try {
    response = await send(prepared.url, {
      method: 'PUT',
      headers: uploadHeaders(prepared.headers),
      body: Uint8Array.from(bytes),
      redirect: 'error',
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    throw new LinearUploadError(
      `The upload did not reach Linear: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!response.ok)
    throw new LinearUploadError(`Linear refused the upload with HTTP ${String(response.status)}.`);
}

/** The pictures that reached Linear, each with the markdown that shows it, and why the others did not. */
export interface UploadedPictures {
  readonly shown: readonly {
    readonly label: string;
    readonly markdown: string;
    readonly assetUrl: string | null;
  }[];
  readonly failed: readonly string[];
}

/**
 * Uploads each picture one at a time (a signed URL lasts a minute, so each is prepared just before it is sent).
 * A picture whose file is gone, or that Linear refuses, is left out and named; a Linear that is down or refuses
 * its sign-in ends the run, since the rest would fail the same way.
 */
export async function uploadPictures(
  db: DbReader,
  pictures: readonly ReporterPicture[],
  uploader: PictureUploader,
  send: typeof fetch,
): Promise<UploadedPictures> {
  const shown: { label: string; markdown: string; assetUrl: string | null }[] = [];
  const failed: string[] = [];
  for (const picture of pictures) {
    let bytes: Uint8Array;
    try {
      bytes = await readFile(imagePath(db, picture));
    } catch {
      failed.push(`${picture.label} is no longer kept`);
      continue;
    }
    try {
      const prepared = await uploader.preparePicture({
        filename: picture.name,
        size: bytes.length,
      });
      await sendPicture(prepared, bytes, send);
      shown.push({
        label: picture.label,
        markdown: prepared.markdown,
        assetUrl: prepared.assetUrl,
      });
    } catch (error) {
      failed.push(`${picture.label}: ${error instanceof Error ? error.message : String(error)}`);
      break;
    }
  }
  return { shown, failed };
}

/** The part of a comment that shows the pictures, or says why there are none. */
export function picturesText(input: {
  readonly uploaded: UploadedPictures;
  readonly more: number;
  readonly offered: number;
  /** What a landing says of the after it has none of, after its pictures. */
  readonly note?: string;
}): string {
  const { uploaded, more, offered } = input;
  const lines: string[] = [];
  if (uploaded.shown.length > 0) {
    lines.push('**Pictures**');
    for (const picture of uploaded.shown) lines.push('', picture.label, picture.markdown);
  }
  const left = more + (offered - uploaded.shown.length);
  if (left > 0)
    lines.push(
      '',
      `${String(left)} more ${left === 1 ? 'picture is' : 'pictures are'} in 10db${
        uploaded.failed.length === 0
          ? '.'
          : `, which did not upload (${uploaded.failed.join('; ')}).`
      }`,
    );
  if (input.note !== undefined && input.note !== '') lines.push('', input.note);
  return lines.join('\n');
}

/** The one line that says a task has no pictures, and why. Never names a pull request. */
export const skippedText = (reason: string): string =>
  `No before and after pictures were taken. ${reason}.`;

/** The line that says a task has pictures but no after, and why. */
export const noAfterText = (reason: string): string => `No after picture was taken. ${reason}.`;

/** Said when the after was still being taken as a comment that shows the pictures was written. */
export const STILL_TAKING_AFTER_TEXT =
  'The after picture was still being taken when this was written; it is in 10db once done.';

/** Said on the `ended` comment of a local copy's task, whose after is taken once its change lands. */
export const LATER_TEXT =
  'The before and after pictures follow in a comment when the change lands in the project.';

/** Said when the pictures were still being taken as the comment was written. */
export const STILL_TAKING_TEXT =
  'The before and after pictures were still being taken when this was written; they are in 10db once done.';

/** Whether an owed update waits for its task's pictures: it carries them, or the word on why it has none. */
export const carriesPictures = (event: LinearEventKind): boolean =>
  event === LinearEventKind.Ended ||
  event === LinearEventKind.PrMerged ||
  event === LinearEventKind.Landed;

/** What an owed update's comment says of the task's pictures: words alone, or the pictures to upload for it. */
export type PicturesToShow =
  | { readonly text: string }
  | {
      readonly pictures: readonly ReporterPicture[];
      readonly more: number;
      /** What a landing says of the after it has none of; empty otherwise. */
      readonly note: string;
    };

/**
 * What an owed update adds to its comment. Pictures go in the `ended` comment, or in the `pr_merged` or `landed`
 * one when none showed before. A local copy's landing is the comment its pictures ride in, since its after is
 * taken once it has landed: the pictures its `ended` comment showed (its before) do not spare it, and only an
 * earlier landing that carried pictures does. What there is to say about missing ones is said once: on the first
 * `ended` comment, or, for a local copy (whose `ended` comment says they follow), on its landing comment, which
 * says it for the after too when a before is all it can show.
 */
export function picturesToShow(input: {
  readonly db: DbReader;
  readonly post: Pick<LinearPostDto, 'id' | 'event' | 'taskId' | 'detail'>;
  readonly outlook: (taskId: TaskId) => PicturesOutlook;
}): PicturesToShow {
  const { db, post } = input;
  const none = { text: '' };
  if (!carriesPictures(post.event)) return none;
  const landing = post.event === LinearEventKind.Landed && post.detail[LOCAL_LANDING] === true;
  const earlier = listLinearPosts(db, post.taskId).filter(
    (p) => p.id !== post.id && p.state === LinearPostState.Recorded,
  );
  const carried = earlier.some(
    (p) => p.attachmentUrl !== null && (!landing || p.event === LinearEventKind.Landed),
  );
  if (carried) return none;
  const { pictures, more, hasAfter, notes } = reporterPictures(db, post.taskId);
  const speaks =
    post.event === LinearEventKind.Ended
      ? !earlier.some((p) => p.event === LinearEventKind.Ended)
      : landing;
  if (pictures.length > 0) {
    const missing = landing && !hasAfter;
    return {
      pictures,
      more,
      note: [...notes, ...(missing ? [afterWordOf(input.outlook(post.taskId))] : [])]
        .filter((line) => line !== '')
        .join('\n\n'),
    };
  }
  if (!speaks) return none;
  // What the verdict says of the routes (they look the same, or never finished loading) is the answer.
  if (notes.length > 0) return { text: notes.join('\n\n') };
  const outlook = input.outlook(post.taskId);
  return {
    text:
      outlook.kind === 'skipped'
        ? skippedText(outlook.reason)
        : outlook.kind === 'wait'
          ? STILL_TAKING_TEXT
          : outlook.kind === 'later' && post.event === LinearEventKind.Ended
            ? LATER_TEXT
            : outlook.kind === 'none' && landing && outlook.why !== undefined
              ? skippedText(outlook.why)
              : '',
  };
}

/** What a landing that shows a before says of the after it has none of, from what the pictures service expects. */
function afterWordOf(outlook: PicturesOutlook): string {
  switch (outlook.kind) {
    case 'skipped':
      return noAfterText(outlook.reason);
    case 'wait':
      return STILL_TAKING_AFTER_TEXT;
    case 'none':
      return outlook.why === undefined ? '' : noAfterText(outlook.why);
    case 'later':
      return '';
  }
}

/** The address a row records for the pictures its comment shows: the first one's, or null when none reached Linear. */
export const attachmentOf = (uploaded: UploadedPictures): string | null =>
  uploaded.shown[0]?.assetUrl ?? uploaded.shown[0]?.markdown ?? null;

/**
 * What an owed update adds to its comment when 10db holds a Linear sign-in of its own, and the first picture's
 * address to record on its row: the pictures are uploaded here, through that sign-in.
 */
export async function picturesFor(input: {
  readonly db: DbReader;
  readonly post: Pick<LinearPostDto, 'id' | 'event' | 'taskId' | 'detail'>;
  readonly uploader: PictureUploader;
  readonly outlook: (taskId: TaskId) => PicturesOutlook;
  readonly send: typeof fetch;
}): Promise<{ readonly text: string; readonly attachmentUrl: string | null }> {
  const show = picturesToShow(input);
  if ('text' in show) return { text: show.text, attachmentUrl: null };
  const uploaded = await uploadPictures(input.db, show.pictures, input.uploader, input.send);
  return {
    text: picturesText({
      uploaded,
      more: show.more,
      offered: show.pictures.length,
      note: show.note,
    }),
    attachmentUrl: attachmentOf(uploaded),
  };
}
