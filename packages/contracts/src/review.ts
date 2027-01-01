import { z } from 'zod';
import {
  InboxItemId,
  PassId,
  PersonId,
  ProjectId,
  ReviewLinkId,
  TaskId,
  TaskScreenId,
} from './ids';
import { PagePick, PickElement, PickRect } from './page-pick';

// The review loop's wire (spec ~/Agents/notes/10db/specs/2026-11-28-10db-review-loop-design.md §2, §3.2, §4.5,
// §8): the router (a Cloudflare Worker), the review shell, the door and the daemon all parse with these
// schemas. This file imports nothing from Node, so the Worker and the shell bundle it. Every body carries
// `v`, and a `v` other than `REVIEW_V` is refused.

export const REVIEW_V = 1;
const V = z.literal(REVIEW_V);

const Timestamp = z.iso.datetime();
const Base32 = (length: number) => new RegExp(`^[a-z2-7]{${String(length)}}$`);
const Hex = (length: number) => new RegExp(`^[0-9a-f]{${String(length)}}$`);

export { readReviewFragment, reviewFragment, REVIEW_ENTRY_PATH } from './review-fragment';

/** `<install, 8><link, 10><tag, 8>` in lowercase base32. */
export const ReviewLabel = z
  .string()
  .regex(Base32(26), 'expected a review label')
  .brand<'ReviewLabel'>();
export type ReviewLabel = z.infer<typeof ReviewLabel>;

export const ReviewInstallId = z
  .string()
  .regex(Base32(8), 'expected a review install id')
  .brand<'ReviewInstallId'>();
export type ReviewInstallId = z.infer<typeof ReviewInstallId>;

/** A note's id, made by the router; the Mac trusts it for equality only. */
export const ReviewNoteId = z
  .string()
  .regex(Base32(16), 'expected a review note id')
  .brand<'ReviewNoteId'>();
export type ReviewNoteId = z.infer<typeof ReviewNoteId>;

/** A reviewer's session id, made by the router; it sits inside a dotted session token, so it has no dot. */
export const ReviewSessionId = z
  .string()
  .regex(Base32(16), 'expected a review session id')
  .brand<'ReviewSessionId'>();
export type ReviewSessionId = z.infer<typeof ReviewSessionId>;

/** Made by the shell, so a retried Send is stored once. */
export const ReviewSendId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,64}$/, 'expected a send id')
  .brand<'ReviewSendId'>();
export type ReviewSendId = z.infer<typeof ReviewSendId>;

const Generation = z.int().nonnegative();
const Epoch = z.int().nonnegative();
const Hostname = z.string().min(1).max(253);

// The door's signature (§2.4)

/** The label and session of a signed request that is for no link (`hello`, `mail`). */
export const DOOR_NO_LINK = '-';
export const DOOR_HEADER = 'x-10db-door';
export const DOOR_SKEW_SECONDS = 60;
/** On a refusal the door itself made (value `1`); the door removes it from an app's answer. */
export const DOOR_REFUSED_HEADER = 'x-10db-door-refused';
/** The frame's fields the request line doesn't carry, sent beside the signature. */
export const DOOR_FRAME_HEADERS = {
  label: 'x-10db-label',
  epoch: 'x-10db-epoch',
  generation: 'x-10db-generation',
  session: 'x-10db-session',
} as const;

const DOOR_VERSION = `v${String(REVIEW_V)}`;
const DOOR_HEADER_PATTERN = new RegExp(`^${DOOR_VERSION},([0-9]{1,12}),([0-9a-f]{64})$`);

export const DoorFrame = z.strictObject({
  v: V,
  /** Unix seconds. */
  time: z.int().nonnegative(),
  method: z.string().regex(/^[A-Z]{1,16}$/),
  label: z.union([ReviewLabel, z.literal(DOOR_NO_LINK)]),
  epoch: Epoch,
  /** The request's path and query as sent, no host: visible ASCII, so no line break can enter the input. */
  path: z
    .string()
    .max(8_192)
    .regex(/^\/[\x21-\x7e]*$/),
  generation: Generation,
  session: z.union([ReviewSessionId, z.literal(DOOR_NO_LINK)]),
});
export type DoorFrame = z.infer<typeof DoorFrame>;

/** The exact bytes both sides sign: the frame's fields in that order, one per line. */
export function doorSigningInput(input: DoorFrame): string {
  // Parsed again here, so no caller's field can carry a line break into the signed bytes.
  const frame = DoorFrame.parse(input);
  return [
    String(frame.v),
    String(frame.time),
    frame.method,
    frame.label,
    String(frame.epoch),
    frame.path,
    String(frame.generation),
    frame.session,
  ].join('\n');
}

/** `v1,<unix seconds>,<hex hmac>`; null for anything else. */
export function parseDoorHeader(value: string): { time: number; mac: string } | null {
  const match = DOOR_HEADER_PATTERN.exec(value);
  if (match === null) return null;
  const [, time, mac] = match;
  if (time === undefined || mac === undefined) return null;
  return { time: Number(time), mac };
}

export function formatDoorHeader(time: number, mac: string): string {
  return `${DOOR_VERSION},${String(time)},${mac}`;
}

/** The door's answer to a signed `GET /__10db/hello`. */
export const DoorHello = z.strictObject({ v: V, now: z.int().nonnegative() });
export type DoorHello = z.infer<typeof DoorHello>;

// Notes (§3.2, §4.5)

export const REVIEW_NOTE_TEXT_MAX = 4_000;
export const REVIEW_SEND_NOTES_MAX = 8;
/** The Sends a link takes in all; the router and the Mac each count them. */
export const REVIEW_LINK_SENDS_MAX = 50;
export const REVIEW_ROUTE_MAX = 2_048;
/** A Send's whole body; checked on the request's bytes by the Worker and the daemon, not here. */
export const REVIEW_SEND_BYTES_MAX = 64 * 1024;

export const ReviewNoteStatus = {
  Sent: 'sent',
  Received: 'received',
  Deciding: 'deciding',
  Working: 'working',
  Done: 'done',
  Declined: 'declined',
  Undelivered: 'undelivered',
} as const;
export type ReviewNoteStatus = (typeof ReviewNoteStatus)[keyof typeof ReviewNoteStatus];

/** What the picker reports of one selection, as Pick on Page's element names it. */
export const ReviewPick = z.strictObject({
  selector: PickElement.shape.selector,
  text: PickElement.shape.text,
  tag: PickElement.shape.tag,
  box: PickRect,
  /**
   * Set when the reviewer drew a box: where it lies in what the element holds, from its top left corner with
   * nothing scrolled. The element is then only the smallest one round the box, and the text is the box's.
   */
  area: PickRect.optional(),
  viewport: PagePick.shape.viewport,
});
export type ReviewPick = z.infer<typeof ReviewPick>;

/**
 * A path on the page itself: visible ASCII, and no leading `//` or `/\`, which a browser reads as another
 * host.
 */
const Route = z
  .string()
  .max(REVIEW_ROUTE_MAX)
  .regex(/^\/(?![/\\])[\x21-\x7e]*$/);
const NoteText = z.string().min(1).max(REVIEW_NOTE_TEXT_MAX);
const Version = z.int().positive();
const Reply = z.string().min(1).max(REVIEW_NOTE_TEXT_MAX);

export const ReviewNoteInput = z.strictObject({
  route: Route,
  pick: ReviewPick.nullable(),
  text: NoteText,
});
export type ReviewNoteInput = z.infer<typeof ReviewNoteInput>;

export const ReviewSend = z.strictObject({
  v: V,
  sendId: ReviewSendId,
  notes: z.array(ReviewNoteInput).min(1).max(REVIEW_SEND_NOTES_MAX),
  sentAt: Timestamp,
});
export type ReviewSend = z.infer<typeof ReviewSend>;

/** A note as the router stored it and the Mac pulls it. */
export const ReviewNote = z.strictObject({
  v: V,
  id: ReviewNoteId,
  label: ReviewLabel,
  sendId: ReviewSendId,
  generation: Generation,
  receivedAt: Timestamp,
  route: Route,
  pick: ReviewPick.nullable(),
  text: NoteText,
});
export type ReviewNote = z.infer<typeof ReviewNote>;

export const MailAnswer = { Applied: 'applied', Refused: 'refused' } as const;
export type MailAnswer = (typeof MailAnswer)[keyof typeof MailAnswer];

export const MailRefusal = {
  Malformed: 'malformed',
  UnknownLink: 'unknown_link',
  OverLimit: 'over_limit',
} as const;
export type MailRefusal = (typeof MailRefusal)[keyof typeof MailRefusal];

// The control API (`control.<domain>`): the daemon calls, the router answers

/** `rc1.<install>.<tag>.<secret>`. */
export const ReviewControlToken = z
  .string()
  .max(200)
  .regex(/^rc1\.[a-z2-7]{8}\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{32,128}$/);

export const CreateInstallBody = z.strictObject({
  v: V,
  /** Visible ASCII, at most 100 characters: macOS caps a socket's path at 104 bytes. */
  doorSocket: z
    .string()
    .max(100)
    .regex(/^\/[\x21-\x7e]+$/),
});
export type CreateInstallBody = z.infer<typeof CreateInstallBody>;

export const CreateInstallAnswer = z.strictObject({
  v: V,
  install: ReviewInstallId,
  controlToken: ReviewControlToken,
  domain: Hostname,
  tunnel: z.strictObject({ id: z.uuid(), hostname: Hostname, token: z.string().min(1).max(4_096) }),
});
export type CreateInstallAnswer = z.infer<typeof CreateInstallAnswer>;

export const PutDoorKeyBody = z.strictObject({
  v: V,
  /** 32 bytes, base64. */
  key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
});
export type PutDoorKeyBody = z.infer<typeof PutDoorKeyBody>;

export const RouterCheckBody = z.strictObject({
  v: V,
  /** Run one PBKDF2 at the link's count first, to see the CPU limit. */
  password: z.boolean(),
});
export type RouterCheckBody = z.infer<typeof RouterCheckBody>;

export const RouterCheckAnswer = z.strictObject({
  v: V,
  ok: z.boolean(),
  /** The status the signed `hello` got through the tunnel; null when none came within 4 s. */
  status: z.int().min(100).max(599).nullable(),
  /** Unix seconds. */
  routerTime: z.int().nonnegative(),
  /** The door's `now`, unix seconds; null without an answer. */
  doorTime: z.int().nonnegative().nullable(),
  /** What the Worker's own Cloudflare token may do. */
  token: z.strictObject({
    tunnels: z.boolean(),
    dns: z.boolean(),
    /** The token can see a Worker, so it can do more than tunnels and DNS. */
    seesWorkers: z.boolean().optional(),
    /** What some deployed Workers send in place of `seesWorkers`: true for every token, so nothing reads it. */
    wide: z.boolean().optional(),
  }),
});
export type RouterCheckAnswer = z.infer<typeof RouterCheckAnswer>;

const Sha256Hex = z.string().regex(Hex(64));

/**
 * What a router was built from: `apps/router/scripts/router-build.ts` makes one for the router a deploy sends
 * and one for the 10db built from the same checkout.
 */
export const RouterBuild = z.object({
  /** Over the reviewer's page and the router's own code, as built. */
  digest: Sha256Hex,
  /** The checkout's commit time in unix seconds, which orders two builds whose digests differ; 0 when git named none. */
  committedAt: z.int().nonnegative(),
});
export type RouterBuild = z.infer<typeof RouterBuild>;

/**
 * `GET /build`. A router deployed before this call answers 404. It is a call of its own, not a field of
 * `RouterCheckAnswer`, because a 10db older than its router refuses a check with a field it doesn't know.
 */
export const RouterBuildAnswer = RouterBuild.extend({ v: V });
export type RouterBuildAnswer = z.infer<typeof RouterBuildAnswer>;

export const ReviewLinkNames = z.strictObject({
  builder: z.string().min(1).max(80),
  reviewer: z.string().min(1).max(80),
});
export type ReviewLinkNames = z.infer<typeof ReviewLinkNames>;

export const CreateLinkBody = z.strictObject({
  v: V,
  secretHash: Sha256Hex,
  /** PBKDF2-SHA-256 at 100,000: the 32-byte hash and the 16-byte salt, in hex. */
  password: z.strictObject({ hash: Sha256Hex, salt: z.string().regex(Hex(32)) }).nullable(),
  expiresAt: Timestamp,
  names: ReviewLinkNames,
});
export type CreateLinkBody = z.infer<typeof CreateLinkBody>;

export const CreateLinkAnswer = z.strictObject({ v: V, label: ReviewLabel, hostname: Hostname });
export type CreateLinkAnswer = z.infer<typeof CreateLinkAnswer>;

export const PutLinkBody = z.strictObject({
  v: V,
  generation: Generation.optional(),
  epoch: Epoch.optional(),
  secretHash: Sha256Hex.optional(),
  expiresAt: Timestamp.optional(),
  ended: z.literal(true).optional(),
});
export type PutLinkBody = z.infer<typeof PutLinkBody>;

/** At most 50 Sends of 8 notes a link; one pull carries at most this many. */
export const REVIEW_MAIL_MAX = 400;

export const MailBatch = z.strictObject({ v: V, notes: z.array(ReviewNote).max(REVIEW_MAIL_MAX) });
export type MailBatch = z.infer<typeof MailBatch>;

export const MailAck = z.discriminatedUnion('answer', [
  z.strictObject({ id: ReviewNoteId, answer: z.literal(MailAnswer.Applied) }),
  z.strictObject({
    id: ReviewNoteId,
    answer: z.literal(MailAnswer.Refused),
    reason: z.enum(MailRefusal),
  }),
]);
export type MailAck = z.infer<typeof MailAck>;

export const MailAckBody = z.strictObject({
  v: V,
  answers: z.array(MailAck).min(1).max(REVIEW_MAIL_MAX),
});
export type MailAckBody = z.infer<typeof MailAckBody>;

export const PutNoteStatusBody = z.strictObject({
  v: V,
  status: z.enum(ReviewNoteStatus),
  version: Version.optional(),
  reply: Reply.optional(),
});
export type PutNoteStatusBody = z.infer<typeof PutNoteStatusBody>;

// The reviewer's side (`<label>.<domain>`): the shell calls, the router answers

export const ShellEnterBody = z.strictObject({
  v: V,
  secret: z.string().min(1).max(200),
  password: z.string().min(1).max(200).optional(),
});
export type ShellEnterBody = z.infer<typeof ShellEnterBody>;

export const ShellNoteDto = z.strictObject({
  id: ReviewNoteId,
  text: NoteText,
  status: z.enum(ReviewNoteStatus),
  version: Version.optional(),
  reply: Reply.optional(),
});
export type ShellNoteDto = z.infer<typeof ShellNoteDto>;

export const ShellState = z.strictObject({
  v: V,
  generation: Generation,
  names: ReviewLinkNames,
  notes: z.array(ShellNoteDto).max(REVIEW_MAIL_MAX),
  ended: z.boolean(),
});
export type ShellState = z.infer<typeof ShellState>;

const Ticket = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);

export const ShellEnterAnswer = z.strictObject({ v: V, ticket: Ticket, state: ShellState });
export type ShellEnterAnswer = z.infer<typeof ShellEnterAnswer>;

/** Why `POST /__10db/enter` answered 401. */
export const ShellEnterRefusal = {
  PasswordRequired: 'password_required',
  WrongPassword: 'wrong_password',
} as const;
export type ShellEnterRefusal = (typeof ShellEnterRefusal)[keyof typeof ShellEnterRefusal];

export const ShellSendAnswer = z.strictObject({
  v: V,
  notes: z
    .array(z.strictObject({ id: ReviewNoteId, status: z.enum(ReviewNoteStatus) }))
    .max(REVIEW_SEND_NOTES_MAX),
});
export type ShellSendAnswer = z.infer<typeof ShellSendAnswer>;

export const ShellTicketBody = z.strictObject({ v: V });
export type ShellTicketBody = z.infer<typeof ShellTicketBody>;

// Links on the Mac (§3, §8): `/review-links` and the rows behind it

export const ReviewLinkState = {
  Creating: 'creating',
  Ready: 'ready',
  Failed: 'failed',
  Broken: 'broken',
  Ended: 'ended',
} as const;
export type ReviewLinkState = (typeof ReviewLinkState)[keyof typeof ReviewLinkState];

export const ReviewGenerationState = {
  Queued: 'queued',
  Building: 'building',
  Live: 'live',
  Draining: 'draining',
  Failed: 'failed',
  Ended: 'ended',
} as const;
export type ReviewGenerationState =
  (typeof ReviewGenerationState)[keyof typeof ReviewGenerationState];

/**
 * How a project's guest build is previewed (§3.4). A field it leaves out takes its default, so a project
 * that declares nothing gets `framing: rewrite`: the door lets the shell frame the build.
 */
export const GuestAdapter = z.strictObject({
  /** `app`: the build itself lets the shell's origin frame it. `rewrite`: the door sets the framing headers. */
  framing: z.enum(['app', 'rewrite']).default('rewrite'),
  /** `off` takes text-only notes. */
  picker: z.enum(['inject', 'off']).default('inject'),
  /** `refuse` answers a request with `Service-Worker: script` 404. */
  serviceWorker: z.enum(['refuse', 'allow']).default('refuse'),
  /** `perGeneration`: each generation's commands make their own data; `shared`: one data set serves two. */
  data: z.enum(['perGeneration', 'shared']).default('perGeneration'),
});
export type GuestAdapter = z.infer<typeof GuestAdapter>;

/**
 * Where a link opens: the door's rule for a generation's route, which `open` sends as `Location`. No
 * leading `//` and no backslash anywhere, which a browser reads as a slash, so it stays on the app's host.
 */
export const LinkRoute = z
  .string()
  .max(REVIEW_ROUTE_MAX)
  .regex(/^\/(?!\/)[\x21-\x5b\x5d-\x7e]*$/, 'expected a path on the page, with no // or \\');

/** How long a link lasts from now, as the Share dialog offers it. */
export const ReviewLinkExpiry = { Hour: '1h', Day: '1d', Week: '7d', Month: '30d' } as const;
export type ReviewLinkExpiry = (typeof ReviewLinkExpiry)[keyof typeof ReviewLinkExpiry];

export const REVIEW_LINK_LIFE_MAX_DAYS = 30;
export const REVIEW_EXTEND_DAYS = 7;

/** Extend's new expiry: max(expiresAt, min(now + 7 days, createdAt + 30 days)). It never shortens a link. */
export function extendedExpiry(link: { createdAt: string; expiresAt: string }, now: Date): string {
  const day = 24 * 60 * 60 * 1000;
  const wanted = now.getTime() + REVIEW_EXTEND_DAYS * day;
  const ceiling = new Date(link.createdAt).getTime() + REVIEW_LINK_LIFE_MAX_DAYS * day;
  const current = new Date(link.expiresAt).getTime();
  return new Date(Math.max(current, Math.min(wanted, ceiling))).toISOString();
}

/** Where a link is while its app comes up: a Creating one's three steps, or a Ready one's that starts over or again. */
export const ReviewLinkProgress = {
  Copying: 'copying',
  Starting: 'starting',
  Checking: 'checking',
} as const;
export type ReviewLinkProgress = (typeof ReviewLinkProgress)[keyof typeof ReviewLinkProgress];

export const CreateReviewLinkBody = z.strictObject({
  taskId: TaskId,
  route: LinkRoute,
  name: z.string().min(1).max(80),
  stakeholderId: PersonId.nullable(),
  expiresIn: z.enum(ReviewLinkExpiry),
  password: z.string().min(8).max(200).nullable(),
});
export type CreateReviewLinkBody = z.infer<typeof CreateReviewLinkBody>;

/** A link as the builder's clients see it: never its secret, the secret's hash, or the commands it runs. */
export const ReviewLinkDto = z.strictObject({
  id: ReviewLinkId,
  projectId: ProjectId,
  passId: PassId,
  taskId: TaskId,
  route: LinkRoute,
  name: z.string(),
  label: ReviewLabel,
  state: z.enum(ReviewLinkState),
  failure: z.string().nullable(),
  /** A later turn has settled for this page in this pass. A hand edit need not have a turn. */
  hasLaterTurns: z.boolean().optional(),
  liveGeneration: z.int().positive().nullable(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
  routerToldAt: Timestamp.nullable(),
  /** Null unless the link is Creating. */
  progress: z.enum(ReviewLinkProgress).nullable(),
  /** Why its app has not started yet, while it waits for memory; null otherwise. */
  waits: z.string().nullable(),
  /** The page's own label, or its task's title. */
  pageLabel: z.string(),
  openNotes: z.int().nonnegative(),
  feedbackCardId: InboxItemId.nullable(),
});
export type ReviewLinkDto = z.infer<typeof ReviewLinkDto>;

/** `GET /review-links/:id/url`: the link's address, which no other DTO holds. */
export const ReviewLinkUrlDto = z.strictObject({ url: z.url().max(4_096) });
export type ReviewLinkUrlDto = z.infer<typeof ReviewLinkUrlDto>;

/** Why Share can't make a link now, in Create's order; `words` is the sentence the dialog shows. */
export const ShareRefusalCode = {
  Busy: 'busy',
  NoRouter: 'no_router',
  NoSandbox: 'no_sandbox',
  NotInPass: 'not_in_pass',
  NoApp: 'no_app',
  NoLoopback: 'no_loopback',
  Disk: 'disk',
  ThreeLinks: 'three_links',
} as const;
export type ShareRefusalCode = (typeof ShareRefusalCode)[keyof typeof ShareRefusalCode];

export const ShareCheckDto = z.strictObject({
  refusal: z.strictObject({ code: z.enum(ShareRefusalCode), words: z.string() }).nullable(),
  /** The page's link that is still Creating, which the dialog opens on. */
  building: ReviewLinkId.nullable(),
});
export type ShareCheckDto = z.infer<typeof ShareCheckDto>;

export const ReviewCropState = { Pending: 'pending', Taken: 'taken', None: 'none' } as const;
export type ReviewCropState = (typeof ReviewCropState)[keyof typeof ReviewCropState];

/** A note as the builder's clients see it. */
export const ReviewNoteDto = z.strictObject({
  id: ReviewNoteId,
  linkId: ReviewLinkId,
  route: Route,
  /** No page reported a location, so route names only the link's starting path. */
  openingRouteOnly: z.literal(true).optional(),
  /** `area` is a box the reviewer drew, whose tag names only what it lies in. */
  pick: z
    .strictObject({ tag: z.string(), text: z.string(), area: z.literal(true).optional() })
    .nullable(),
  text: NoteText,
  late: z.boolean(),
  closed: z.boolean(),
  crop: z.enum(ReviewCropState),
  cropScreenId: TaskScreenId.nullable(),
});
export type ReviewNoteDto = z.infer<typeof ReviewNoteDto>;

/** `InboxItemDto.detail` of a Feedback card. */
export const FeedbackCardDetail = z.strictObject({
  linkId: ReviewLinkId,
  taskId: TaskId,
  reviewer: z.string(),
  pageLabel: z.string(),
  route: LinkRoute,
  notes: z.int().nonnegative(),
  /** The task Make Task filed from the notes. */
  taskFiled: TaskId.optional(),
});
export type FeedbackCardDetail = z.infer<typeof FeedbackCardDetail>;

export const FeedbackChoice = { MakeTask: 'make_task', Dismiss: 'dismiss' } as const;
export type FeedbackChoice = (typeof FeedbackChoice)[keyof typeof FeedbackChoice];

// The picker's channel: `postMessage` between the app's frame and the shell. Plain types, no schema: the
// picker and the shell import types only and check each field by hand; the Worker parses the Send.

/** A pick's id, made by the picker: `^[a-z0-9]{6,24}$`. */
export type ReviewPickId = string;
export type PickerMessage =
  // frame to shell
  /** `areas`: this picker takes a drag as a box. An installed 10db may serve an older one, which doesn't. */
  | { v: typeof REVIEW_V; kind: 'ready'; route: string; areas?: true }
  | { v: typeof REVIEW_V; kind: 'route'; route: string }
  | { v: typeof REVIEW_V; kind: 'picked'; id: ReviewPickId; route: string; pick: ReviewPick };
export type ShellPickerMessage =
  // shell to frame
  | { v: typeof REVIEW_V; kind: 'select'; on: boolean }
  | { v: typeof REVIEW_V; kind: 'drop'; ids: ReviewPickId[] };
export const REVIEW_PICKER_PATH = '/__10db/picker.js';

/** Create's answer: the URL carries the secret, and this is its one trip out of the Mac. */
export const CreateReviewLinkAnswer = z.strictObject({
  link: ReviewLinkDto,
  url: z.url().max(4_096),
});
export type CreateReviewLinkAnswer = z.infer<typeof CreateReviewLinkAnswer>;

// The Mac's own API (`/review-router`)

export const ReviewRouterState = { NotConnected: 'not_connected', Connected: 'connected' } as const;
export type ReviewRouterState = (typeof ReviewRouterState)[keyof typeof ReviewRouterState];

export const ReviewTunnelState = {
  Stopped: 'stopped',
  Fetching: 'fetching',
  Starting: 'starting',
  Running: 'running',
  Backoff: 'backoff',
  Refused: 'refused',
} as const;
export type ReviewTunnelState = (typeof ReviewTunnelState)[keyof typeof ReviewTunnelState];

export const ReviewRoadFailure = {
  RouterUnreachable: 'router_unreachable',
  Unauthorized: 'unauthorized',
  TunnelDown: 'tunnel_down',
  /** Right after Connect: Cloudflare still answered the new tunnel's name with 522 for a minute. */
  TunnelNotReached: 'tunnel_not_reached',
  DoorRefused: 'door_refused',
  CpuLimit: 'cpu_limit',
} as const;
export type ReviewRoadFailure = (typeof ReviewRoadFailure)[keyof typeof ReviewRoadFailure];

export const ReviewRoadWarning = {
  ClockSkew: 'clock_skew',
  WideToken: 'wide_token',
  TokenPolicy: 'token_policy',
} as const;
export type ReviewRoadWarning = (typeof ReviewRoadWarning)[keyof typeof ReviewRoadWarning];

/**
 * A link's shell origin, which may frame its build: `https://<hostname>`, or for a loopback router (the
 * stand-in, `wrangler dev`) its own scheme and port, as the Worker's `PUBLIC_SCHEME` and `PUBLIC_PORT` give.
 */
export function reviewShellOrigin(routerAddress: string, hostname: string): string {
  const router = new URL(routerAddress);
  return router.protocol === 'http:'
    ? `http://${hostname}${router.port === '' ? '' : `:${router.port}`}`
    : `https://${hostname}`;
}

/** The origin a link's app has in the reviewer's browser, beside its shell's, as the Worker's `appHost` names it. */
export function reviewAppOrigin(routerAddress: string, hostname: string): string {
  return reviewShellOrigin(routerAddress, `app-${hostname}`);
}

/** `localhost` (and its subdomains), 127.0.0.0/8 and `[::1]`, as the WHATWG URL parser writes them. */
function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '[::1]' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)
  );
}

/**
 * The plan's rule for Connect's address ("Not connected | Connect; the address isn't https (or loopback
 * http)"): `https`, or `http` on a loopback host for `wrangler dev` and the stand-in; an origin only, with no
 * userinfo, path, query or fragment.
 */
function isRouterAddress(text: string): boolean {
  if (/[?#]/.test(text)) return false;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  if (url.username !== '' || url.password !== '' || url.pathname !== '/') return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname));
}

export const ConnectReviewRouterBody = z.strictObject({
  address: z
    .url()
    .max(2_048)
    .refine(
      isRouterAddress,
      "Enter the router's https address with no path; http works only for a router on this Mac.",
    )
    // The URL parser forgives spaces, a missing `//` and a `/..` path; what is kept is the origin alone.
    .transform((text) => new URL(text).origin),
  setupKey: z
    .string()
    .min(1)
    .max(200)
    // It goes in a header; a header's error would quote it.
    .regex(
      /^[\x21-\x7e]+$/,
      "Copy the setup key again from the deploy's output: it has no spaces.",
    ),
});
export type ConnectReviewRouterBody = z.infer<typeof ConnectReviewRouterBody>;

export const ReviewRoadTestDto = z.strictObject({
  failure: z.enum(ReviewRoadFailure).nullable(),
  clockSkewSeconds: z.number().nullable(),
  warnings: z.array(z.enum(ReviewRoadWarning)),
  /** The account policy the Worker's token lacks, in Cloudflare's words; null when none is missing. */
  missingPolicy: z.string().nullable(),
});
export type ReviewRoadTestDto = z.infer<typeof ReviewRoadTestDto>;

export const ReviewRouterStatusDto = z.strictObject({
  state: z.enum(ReviewRouterState),
  address: z.string().nullable(),
  install: ReviewInstallId.nullable(),
  domain: z.string().nullable(),
  tunnel: z.enum(ReviewTunnelState),
  /** Why the tunnel was refused or the last Connect failed, with what to do next. */
  refusal: z.string().nullable(),
  lastTest: ReviewRoadTestDto.nullable(),
});
export type ReviewRouterStatusDto = z.infer<typeof ReviewRouterStatusDto>;

export const ReviewRouterBuildDto = z.strictObject({
  /** The deployed router is older than the one this 10db was built with; null when that can't be told now. */
  older: z.boolean().nullable(),
});
export type ReviewRouterBuildDto = z.infer<typeof ReviewRouterBuildDto>;

/** Where Set Up Review Links is: its sign-in to Cloudflare, then what 10db does by itself. */
export const RouterSetupStep = {
  Idle: 'idle',
  /** Cloudflare's page is open, waiting for Authorize. */
  Waiting: 'waiting',
  Finding: 'finding',
  Connecting: 'connecting',
  Testing: 'testing',
  /** This Mac is connected; `ReviewRouterStatusDto.lastTest` says whether the test got through. */
  Ready: 'ready',
  /** The chosen accounts hold no router. */
  Missing: 'missing',
  Stopped: 'stopped',
} as const;
export type RouterSetupStep = (typeof RouterSetupStep)[keyof typeof RouterSetupStep];

export const RouterSetupDto = z.strictObject({
  step: z.enum(RouterSetupStep),
  /** Cloudflare's page to open, only while Waiting. */
  authorizeUrl: z.url().nullable(),
  /** The names of the accounts the builder chose. */
  accounts: z.array(z.string()),
  /** The active domains in those accounts. */
  domains: z.array(z.string()),
  /** The router's own domain, once found. */
  domain: z.string().nullable(),
  /** Why it Stopped and what to do, in one or two plain sentences. */
  message: z.string().nullable(),
});
export type RouterSetupDto = z.infer<typeof RouterSetupDto>;
