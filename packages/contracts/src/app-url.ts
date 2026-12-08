import { z } from 'zod';

/** The loopback hosts a project's app address may name: this Mac, never another machine. */
const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Whether `raw` is exactly an `http` or `https` origin on a loopback host (`localhost`, a name under
 * `.localhost`, `127.0.0.1` or `[::1]`), any port: no path, no query, no credentials, written as the
 * browser writes the origin.
 */
export function isLoopbackOrigin(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    url.origin === raw &&
    (LOOPBACK_HOSTS.includes(url.hostname) || url.hostname.endsWith('.localhost'))
  );
}

/** Where the builder's dev server answers (Workbench spec §10): a loopback origin only. */
export const AppUrl = z
  .string()
  .refine(
    isLoopbackOrigin,
    'An app address is an http origin on this Mac, such as http://localhost:8800',
  );
export type AppUrl = z.infer<typeof AppUrl>;
