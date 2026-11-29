import { ReviewInstallId, ReviewLabel, ReviewControlToken } from '@10db/contracts';
import { hmacSha256, sameSecret } from './digests';
import { base32, randomBase32, randomToken } from './encoding';

// A label is `<install, 8><link, 10><tag, 8>` and a control token `rc1.<install>.<tag>.<secret>`; each tag
// is an HMAC-SHA-256 under `LABEL_KEY`, so the Worker can refuse a made-up name before it touches any
// Durable Object. The two inputs carry different prefixes, so neither tag stands for the other.

const LABEL_TAG_LENGTH = 8;
/** The contract's control token takes a tag of 16 to 64 characters. */
const CONTROL_TAG_LENGTH = 16;

async function tag(key: string, kind: 'label' | 'control', body: string, length: number) {
  return base32(await hmacSha256(key, `${kind}\n${body}`)).slice(0, length);
}

export function installOf(label: ReviewLabel): ReviewInstallId {
  // A label's first 8 characters are base32, so they parse as an install id.
  return ReviewInstallId.parse(label.slice(0, 8));
}

export async function mintLabel(key: string, install: ReviewInstallId): Promise<ReviewLabel> {
  const body = `${install}${randomBase32(10)}`;
  return ReviewLabel.parse(`${body}${await tag(key, 'label', body, LABEL_TAG_LENGTH)}`);
}

/** The label when its tag is right; null for anything else. */
export async function checkLabel(key: string, text: string): Promise<ReviewLabel | null> {
  const parsed = ReviewLabel.safeParse(text);
  if (!parsed.success) return null;
  const body = parsed.data.slice(0, 18);
  const expected = await tag(key, 'label', body, LABEL_TAG_LENGTH);
  return (await sameSecret(parsed.data.slice(18), expected)) ? parsed.data : null;
}

export async function mintControlToken(key: string, install: ReviewInstallId): Promise<string> {
  const token = `rc1.${install}.${await tag(key, 'control', install, CONTROL_TAG_LENGTH)}.${randomToken()}`;
  return ReviewControlToken.parse(token);
}

/** The install a control token names when its tag is right; the object checks the secret. */
export async function checkControlToken(
  key: string,
  token: string,
): Promise<ReviewInstallId | null> {
  if (!ReviewControlToken.safeParse(token).success) return null;
  const [, install, given] = token.split('.');
  const id = ReviewInstallId.safeParse(install);
  if (!id.success || given === undefined) return null;
  const expected = await tag(key, 'control', id.data, CONTROL_TAG_LENGTH);
  return (await sameSecret(given, expected)) ? id.data : null;
}
