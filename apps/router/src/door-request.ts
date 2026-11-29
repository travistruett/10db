import {
  DOOR_FRAME_HEADERS,
  DOOR_HEADER,
  DOOR_NO_LINK,
  DoorHello,
  REVIEW_V,
  doorSigningInput,
  formatDoorHeader,
  type DoorFrame,
  type ReviewInstallId,
} from '@10db/contracts';
import { hmacSha256 } from './digests';
import { fromBase64, hex } from './encoding';

// Every request the Worker sends the Mac: signed under the install's door key and fetched from
// `https://t-<install>.<domain>`, the one host the Worker fetches besides Cloudflare's API. Every link of an
// install shares that name and the label rides in headers, outside any cache key, so every fetch here is
// `cache: 'no-store'`: the runtime neither looks in the cache nor stores the answer. Only the Worker calls
// these, never the install object: the Worker's fetch of a name on its own zone goes to the origin (the
// tunnel), while an object's goes in through Cloudflare's front door, to this Worker's route, which
// answers "This link has ended".

/** How long the Mac gets to start answering; past it the shell shows the asleep page. */
export const DOOR_HEAD_TIMEOUT_MS = 4_000;
const OWN_HEADER_PREFIX = 'x-10db-';

export interface DoorRequest {
  domain: string;
  install: ReviewInstallId;
  /** 32 bytes, base64. */
  doorKey: string;
  frame: DoorFrame;
  headers?: Headers;
  body?: ReadableStream | null;
}

export function tunnelHost(install: ReviewInstallId, domain: string): string {
  return `t-${install}.${domain}`;
}

async function sign(doorKey: string, frame: DoorFrame): Promise<string> {
  const key = fromBase64(doorKey);
  if (key === null) throw new TypeError('the door key is not base64');
  return formatDoorHeader(frame.time, hex(await hmacSha256(key, doorSigningInput(frame))));
}

/** The Mac's answer, its body still streaming; null when no head came within the limit or the fetch failed. */
export async function doorFetch(request: DoorRequest): Promise<Response | null> {
  const headers = new Headers();
  for (const [name, value] of request.headers ?? []) {
    if (!name.toLowerCase().startsWith(OWN_HEADER_PREFIX)) headers.append(name, value);
  }
  const { frame } = request;
  headers.set(DOOR_HEADER, await sign(request.doorKey, frame));
  headers.set(DOOR_FRAME_HEADERS.label, frame.label);
  headers.set(DOOR_FRAME_HEADERS.epoch, String(frame.epoch));
  headers.set(DOOR_FRAME_HEADERS.generation, String(frame.generation));
  headers.set(DOOR_FRAME_HEADERS.session, frame.session);
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, DOOR_HEAD_TIMEOUT_MS);
  try {
    return await fetch(`https://${tunnelHost(request.install, request.domain)}${frame.path}`, {
      method: frame.method,
      headers,
      body: request.body ?? null,
      redirect: 'manual',
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch {
    return null;
  } finally {
    // Only the head is timed: a long stream after it isn't cut.
    clearTimeout(timer);
  }
}

export interface DoorHelloResult {
  /** The status the hello got; null when none came within the limit. */
  status: number | null;
  /** The door's clock, unix seconds; null without a well-formed answer. */
  doorTime: number | null;
}

/** One signed `GET /__10db/hello`: the install's (no label) or a link's, at its epoch and generation. */
export async function doorHello(input: {
  domain: string;
  install: ReviewInstallId;
  doorKey: string;
  link: { label: DoorFrame['label']; epoch: number; generation: number } | null;
}): Promise<DoorHelloResult> {
  const answer = await doorFetch({
    domain: input.domain,
    install: input.install,
    doorKey: input.doorKey,
    frame: {
      v: REVIEW_V,
      time: Math.floor(Date.now() / 1000),
      method: 'GET',
      label: input.link?.label ?? DOOR_NO_LINK,
      epoch: input.link?.epoch ?? 0,
      path: '/__10db/hello',
      generation: input.link?.generation ?? 0,
      session: DOOR_NO_LINK,
    },
  });
  if (answer === null) return { status: null, doorTime: null };
  let doorTime: number | null = null;
  try {
    const parsed = DoorHello.safeParse(await answer.json());
    if (answer.ok && parsed.success) doorTime = parsed.data.now;
  } catch {
    doorTime = null;
  }
  return { status: answer.status, doorTime };
}

/** The hint that notes are waiting: one signed `POST /__10db/mail`. Nothing depends on it arriving. */
export async function doorMailHint(input: {
  domain: string;
  install: ReviewInstallId;
  doorKey: string;
}): Promise<void> {
  const answer = await doorFetch({
    ...input,
    frame: {
      v: REVIEW_V,
      time: Math.floor(Date.now() / 1000),
      method: 'POST',
      label: DOOR_NO_LINK,
      epoch: 0,
      path: '/__10db/mail',
      generation: 0,
      session: DOOR_NO_LINK,
    },
  });
  await answer?.body?.cancel();
}
