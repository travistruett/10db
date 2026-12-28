import { elapsedWords } from '../../shell/relative';

/** "3h ago", the short form the goal lines use, or "just now" within a minute. */
export function shortAgo(at: string, now: number = Date.now()): string {
  const age = elapsedWords(at, now);
  return age === '0m' ? 'just now' : `${age} ago`;
}
