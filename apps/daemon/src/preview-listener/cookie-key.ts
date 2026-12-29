import { randomBytes } from 'node:crypto';
import { getAppSetting, setAppSetting } from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';

const KEY_COOKIE_KEY = 'preview.cookieKey';
const CookieKeySetting = z.string().min(43);

/**
 * What the session cookie's project is signed with, made on first use. It is kept, so a browser's cookie still says
 * which project's data it holds after 10db restarts. It opens nothing: a session also has to be live.
 */
export function previewCookieKey(state: StateStore): string {
  const kept = CookieKeySetting.safeParse(getAppSetting(state.db, KEY_COOKIE_KEY));
  if (kept.success) return kept.data;
  const made = randomBytes(32).toString('base64url');
  state.write((ctx) => {
    setAppSetting(ctx, KEY_COOKIE_KEY, made);
  });
  return made;
}
