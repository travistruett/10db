import { isImageFile, tooBigAlone } from './inline-budget';
import type { PictureLimits } from './picture-limits';

// The API refuses an image over a per-image size (10 MB as base64 on the Claude API, 5 MB on Bedrock), over
// 8000 px a side (less once a request holds more than 20 images) and a request over the account's limit, and a
// resumed session resends every earlier image with each request, so one oversize image would end every later
// turn. An image over a cap goes as a path, which `Read` takes in and resizes itself. The caps are those of the
// account the session runs on (`PictureLimits`).
export interface FileSize {
  readonly id: string;
  readonly name: string;
  readonly mediaType: string;
  readonly size: number;
  /** Where the file is kept; its header is read to find a side the API would refuse. */
  readonly storedPath: string;
}

/**
 * The ids of the image files among `files` that go as content blocks, in order: each within the per-image
 * caps (bytes and pixels), together within the per-message cap, and within what is left of the
 * conversation's caps after `spent` bytes (`inlineBytesSpent`) and `held` pictures and PDF pages
 * (`picturesCarried`) sent earlier. Every other image goes as a path.
 */
export function inlineImageIds(
  files: readonly FileSize[],
  spent: number,
  limits: PictureLimits,
  held = 0,
): Set<string> {
  const ids = new Set<string>();
  for (const [id, verdict] of imageVerdicts(files, spent, limits, held))
    if (verdict === 'inline') ids.add(id);
  return ids;
}

/**
 * Why an image goes as a path: it is too big alone, the request holds as many pictures as the model takes, or
 * a cap on the bytes a message or the conversation carries is full.
 */
export type PathReason = 'too-big' | 'too-many' | 'message-full' | 'conversation-full';

/** Why an image is not shown, as the `[file]` line and a message's notice say it. */
export const pathReasonText = (reason: PathReason, limits: PictureLimits): string => {
  switch (reason) {
    case 'too-big':
      // An account that takes no picture at all says that, not that this one is large.
      return limits.imageMaxBytes === 0 ? limits.limitText : 'too large to show inline';
    case 'too-many':
      return `left out: this conversation holds the ${String(limits.maxPictures)} pictures and PDF pages one request to this model takes`;
    case 'message-full':
      return 'left out to keep this message within the image limit';
    case 'conversation-full':
      return `left out to keep the conversation within the image limit (${limits.limitText})`;
  }
};

/** What becomes of each image among `files`: sent as a block, or as a path for this reason. */
function imageVerdicts(
  files: readonly FileSize[],
  spent: number,
  limits: PictureLimits,
  held: number,
): Map<string, 'inline' | PathReason> {
  const verdicts = new Map<string, 'inline' | PathReason>();
  let total = 0;
  let count = held;
  for (const file of files) {
    if (!isImageFile(file)) continue;
    if (tooBigAlone(file, limits)) verdicts.set(file.id, 'too-big');
    else if (count >= limits.maxPictures) verdicts.set(file.id, 'too-many');
    else if (total + file.size > limits.messageMaxBytes) verdicts.set(file.id, 'message-full');
    else if (spent + total + file.size > limits.inlineMaxBytes)
      verdicts.set(file.id, 'conversation-full');
    else {
      total += file.size;
      count += 1;
      verdicts.set(file.id, 'inline');
    }
  }
  return verdicts;
}

/**
 * The images among `shown` (the files a message names) that reach Claude as a path alone, each with why,
 * when `sent` (the files whose images the message carries) go as `inlineImageIds` says after `spent`
 * bytes sent earlier: an image over the per-image cap or the API's pixel limit ('too-big'), or one of
 * `sent` the per-message or conversation cap left out. Any other shown image outside `sent` was sent earlier.
 */
export function pathImageReasons(
  shown: readonly FileSize[],
  sent: readonly FileSize[],
  spent: number,
  limits: PictureLimits,
  held = 0,
): Map<string, PathReason> {
  const verdicts = imageVerdicts(sent, spent, limits, held);
  const reasons = new Map<string, PathReason>();
  for (const file of shown) {
    if (!isImageFile(file)) continue;
    if (tooBigAlone(file, limits)) {
      reasons.set(file.id, 'too-big');
      continue;
    }
    const verdict = verdicts.get(file.id);
    if (verdict !== undefined && verdict !== 'inline') reasons.set(file.id, verdict);
  }
  return reasons;
}

/**
 * Which of `sizes` (PNG bytes, in the order they matter) a tool result may carry as image blocks after
 * `spent` bytes were sent earlier: each within the per-image cap, and together within the per-message cap and
 * what is left of the conversation's. A resumed session resends every image, so one past the request limit
 * would fail every later turn. Answers the indexes sent; the rest are left out.
 */
export function imagesWithinBudget(
  sizes: readonly number[],
  spent: number,
  limits: PictureLimits,
): number[] {
  const room = Math.min(limits.messageMaxBytes, limits.inlineMaxBytes - spent);
  let used = 0;
  const sent: number[] = [];
  sizes.forEach((bytes, index) => {
    if (bytes > limits.imageMaxBytes || used + bytes > room) return;
    used += bytes;
    sent.push(index);
  });
  return sent;
}
