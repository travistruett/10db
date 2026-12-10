import { AccountKind, type AccountId } from '@10db/contracts';

// Shape spec §5.4. How many picture and PDF bytes a conversation's session may carry, worked out from the
// request limit of the account it runs on. A resumed session resends every earlier picture with each request,
// so these are the limits of the account that resumes the conversation, not only of the one that began it.
//
// The figures are the live docs', checked 2026-11-05:
// - Request size: 128 MB on the Claude API (platform.claude.com/docs/en/api/overview, "Request size limits");
//   20 MB on Amazon Bedrock (platform.claude.com/docs/en/build-with-claude/claude-on-amazon-bedrock).
// - One image: 10 MB as base64 on the Claude API, 5 MB as base64 (3.75 MB raw) on Bedrock; 8000 x 8000 px at
//   most; 600 images a request (platform.claude.com/docs/en/build-with-claude/vision, "Image limits and costs").
// - A request with more than 20 images applies a stricter pixel limit to all of them, counting earlier turns,
//   tool results and, on Bedrock, PDFs; 3000 px a side is safe on every platform.
// - PDFs: 600 pages a request (100 under a 1M context), inside the request size limit
//   (platform.claude.com/docs/en/build-with-claude/pdf-support).
// The counts, checked 2026-12-10: 600 images a request, 100 for a model with a 200k-token window (the vision
// page's "Request limits"), and 600 PDF pages, 100 under a 1M window (the PDF page).

const MIB = 1024 * 1024;

/** The most any model takes in one request. */
export const PICTURES_MOST = 600;
const PICTURES_PER_SMALL_WINDOW_REQUEST = 100;

/**
 * The Claude models whose context window is under 1M, as any account spells them (`claude-haiku-4-5`,
 * `us.anthropic.claude-haiku-4-5-20251001-v1:0`, `anthropic/claude-haiku-4.5`): Claude 3, Haiku 4.5, and Sonnet
 * and Opus 4 to 4.5. Every later Claude model has 1M.
 */
const UNDER_1M =
  /claude-(?:3[-.]|(?:haiku-4[-.]5|(?:sonnet|opus)-4(?:[-.][015])?)(?!\d|[-.]\d{1,2}(?!\d)))/i;

/**
 * The most pictures and PDF pages together that one request to this model may hold. The API caps images and
 * PDF pages apart; a PDF reaches a Shape session only by pages, which come back as pictures, so one count
 * keeps both. A `[1m]` launch ID has the 1M window. A model that is not Claude's, or an ID that names no
 * model, gets the larger count: its account's byte budget runs out first.
 */
export function maxPicturesFor(launchId: string): number {
  return UNDER_1M.test(launchId) && !/\[1m\]$/i.test(launchId)
    ? PICTURES_PER_SMALL_WINDOW_REQUEST
    : PICTURES_MOST;
}

export type PicturePlatform = 'claude' | 'bedrock' | 'other';

export interface PictureLimits {
  readonly platform: PicturePlatform;
  /** The request limit, as a notice or a refusal states it: names the platform and the figure. */
  readonly limitText: string;
  /**
   * The largest image sent as a content block. Base64 grows it by 4/3 and the API counts the base64: 7 MiB is
   * 9.8 MB under the Claude API's 10 MB, 3.5 MiB is 4.9 MB under Bedrock's 5 MB.
   */
  readonly imageMaxBytes: number;
  /**
   * The longest side of an image sent as a content block. The API takes at most 8000 px a side, and a request
   * with more than 20 images takes less: a conversation's screens (12) and dropped images (20) can pass that
   * together, and a request that failed on it would fail every later turn too. 3000 px is safe on every
   * platform. Claude Code is not known to shrink an image block, so a larger one goes as a path, which `Read`
   * resizes.
   */
  readonly imageMaxSide: number;
  /**
   * The most image bytes one message carries as content blocks. The docs set no such limit; it keeps one turn
   * from taking a conversation's whole budget.
   */
  readonly messageMaxBytes: number;
  /** The most image bytes a whole conversation carries, dropped images and screens together. */
  readonly inlineMaxBytes: number;
  /**
   * What pictures and PDF pages Claude pulls in with `Read` may add on top of a full inline budget. The two
   * share one pool of their sum (`poolBytes`): Reads may use whatever the inline pictures leave of it, and an
   * inline picture whatever the Reads leave.
   */
  readonly readReserveBytes: number;
  /** The most pictures and PDF pages together a conversation's request holds, by its model (`maxPicturesFor`). */
  readonly maxPictures: number;
}

/** What a platform sets: the sizes. The count is the model's. */
type SizeLimits = Omit<PictureLimits, 'maxPictures'>;

/**
 * 84 MiB of pictures is 117 MB as base64, which leaves about 10 MB of the 128 MB for text: a 1M-token context
 * is about 4 MB, and the rest is tool calls and framing.
 */
const CLAUDE_LIMITS: SizeLimits = {
  platform: 'claude',
  limitText: "the Claude API's 128 MB request limit",
  imageMaxBytes: 7 * MIB,
  imageMaxSide: 3000,
  messageMaxBytes: 18 * MIB,
  inlineMaxBytes: 72 * MIB,
  readReserveBytes: 12 * MIB,
};

/**
 * 11 MiB of pictures is 15.4 MB as base64, which leaves about 4.6 MB of Bedrock's 20 MB for text. PDFs count
 * here too: a Read PDF's pages are charged to the same pool as its pictures.
 */
const BEDROCK_LIMITS: SizeLimits = {
  platform: 'bedrock',
  limitText: "Amazon Bedrock's 20 MB request limit",
  imageMaxBytes: Math.floor(3.5 * MIB),
  imageMaxSide: 3000,
  messageMaxBytes: 6 * MIB,
  inlineMaxBytes: 8 * MIB,
  readReserveBytes: 3 * MIB,
};

/** The sizes of an account of a kind 10db can't place, worded so a Codex conversation never names Bedrock. */
const SMALLEST_SIZES: SizeLimits = {
  ...BEDROCK_LIMITS,
  platform: 'other',
  limitText: 'the 20 MB request limit 10db assumes for this account (the smallest it knows)',
};

/**
 * What a session whose launch can't be resolved is held to: the smallest request limit and the smallest count
 * of the platforms and models 10db knows.
 */
export const STRICTEST_LIMITS: PictureLimits = {
  ...SMALLEST_SIZES,
  maxPictures: PICTURES_PER_SMALL_WINDOW_REQUEST,
};

/**
 * What an OpenRouter account's models take as input, by account and launch ID, from the last read of its list.
 * It is held in memory only, so after a restart nothing is known until the list is read again.
 */
const openRouterInputs = new Map<AccountId, ReadonlyMap<string, readonly string[]>>();

/** Replaces what is known of the account's models: each launch ID with the input modalities it lists. */
export function rememberOpenRouterInputs(
  accountId: AccountId,
  models: readonly { readonly id: string; readonly inputModalities: readonly string[] }[],
): void {
  openRouterInputs.set(accountId, new Map(models.map((m) => [m.id, m.inputModalities])));
}

/** No picture fits: a model that takes no image, or one whose listing is not known, reads none. */
const NO_PICTURES: SizeLimits = {
  ...SMALLEST_SIZES,
  limitText: "this OpenRouter model's listing doesn't say it reads pictures, so none are sent",
  imageMaxBytes: 0,
  messageMaxBytes: 0,
  inlineMaxBytes: 0,
  readReserveBytes: 0,
};

/**
 * The limits of the session an account runs: the sizes are the account's, the count is the model's. `on` names
 * the model, which also decides whether an OpenRouter model is sent pictures at all.
 */
export function pictureLimitsFor(
  kind: AccountKind,
  on?: { readonly accountId: AccountId; readonly launchId: string },
): PictureLimits {
  return {
    ...sizeLimitsFor(kind, on),
    maxPictures: on === undefined ? PICTURES_MOST : maxPicturesFor(on.launchId),
  };
}

function sizeLimitsFor(
  kind: AccountKind,
  on?: { readonly accountId: AccountId; readonly launchId: string },
): SizeLimits {
  switch (kind) {
    case AccountKind.ClaudeSubscription:
    case AccountKind.AnthropicApiKey:
      return CLAUDE_LIMITS;
    case AccountKind.Bedrock:
      return BEDROCK_LIMITS;
    case AccountKind.OpenRouter:
      return on !== undefined &&
        openRouterInputs.get(on.accountId)?.get(on.launchId)?.includes('image') === true
        ? SMALLEST_SIZES
        : NO_PICTURES;
    case AccountKind.OpenaiApiKey:
    case AccountKind.CodexSignin:
      return SMALLEST_SIZES;
  }
}

/** The pool inline pictures and Read pictures and PDFs draw on together, in bytes before base64. */
export const poolBytes = (limits: PictureLimits): number =>
  limits.inlineMaxBytes + limits.readReserveBytes;
