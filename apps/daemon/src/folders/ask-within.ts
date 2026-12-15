import type { AreaNamer, NamedProject } from './propose-areas';
import type { Clock } from '../clock';

/**
 * The model's answer to `prompt`, or null when it fails, is not back within `ms`, or the caller gives
 * up. One signal ends the question whichever way it ends, so nothing it started keeps running, and an
 * asker that ignores its signal still holds no caller past the bound.
 */
export async function askWithin(
  asker: AreaNamer,
  prompt: string,
  ms: number,
  caller?: AbortSignal,
  on?: NamedProject,
  clock?: Clock,
): Promise<string | null> {
  if (caller?.aborted === true) return null;
  const question = new AbortController();
  const stop = (): void => {
    question.abort();
  };
  if (clock === undefined) throw new Error('askWithin requires a clock');
  const timer = clock.setTimeout(stop, ms);
  caller?.addEventListener('abort', stop, { once: true });
  const ended = new Promise<null>((resolve) => {
    question.signal.addEventListener(
      'abort',
      () => {
        resolve(null);
      },
      { once: true },
    );
  });
  try {
    const asked = asker(prompt, question.signal, on);
    asked.catch(() => undefined);
    return await Promise.race([asked, ended]);
  } catch {
    return null;
  } finally {
    timer.cancel();
    caller?.removeEventListener('abort', stop);
    question.abort();
  }
}
