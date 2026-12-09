import { setTimeout as delay } from 'node:timers/promises';
import { composeProjectFor, type AppUrl, type CopyProfile } from '@10db/contracts';
import { realOrSelf, webBinding } from '../sandbox';
import type { TaskCopy } from './copy-task';
import type { SignInDeps } from './sign-in';

// A copy started through its compose profile is ready when its web service is the copy's own and published
// on the port 10db picked, and each health path answers. The engine says the first; the app the second.

const PROBE_EVERY_MS = 1_000;
/** The lowest status that is no answer from the app: a redirect or a page counts as up. */
const FIRST_FAILING_STATUS = 400;

/** What is wrong with the copy's stack, or null when it is ready; `deadline` is the start's end, in epoch ms. */
export async function copyStackProblem(
  deps: SignInDeps,
  profile: CopyProfile,
  copy: TaskCopy,
  port: number,
  appUrl: AppUrl,
  deadline: number,
  signal: AbortSignal,
): Promise<string | null> {
  const project = composeProjectFor(copy.copyId, deps.copyName(copy.copyId));
  let listing: Awaited<ReturnType<typeof deps.stacks.containersOf>>;
  try {
    listing = await deps.stacks.containersOf(project);
  } catch {
    return "Docker's answer about the copy's stack could not be read";
  }
  if (listing.engineDown) return "Docker isn't running";
  const bound = webBinding(listing.containers, {
    project,
    folders: [copy.folder, realOrSelf(copy.folder)],
    service: profile.compose.web.service,
    port: profile.compose.web.port,
    hostPort: port,
  });
  if (!bound.ok) return bound.problem;
  // With no health path, the app answering at all is what ready means.
  const probes: readonly string[] =
    profile.compose.health.length === 0 ? [''] : profile.compose.health;
  for (const path of probes) {
    for (;;) {
      if (signal.aborted) return 'The start was stopped';
      const last =
        path === ''
          ? (await deps.answers(appUrl))
            ? 200
            : null
          : await deps.statusAt(appUrl, path, signal);
      if (last !== null && last < FIRST_FAILING_STATUS) break;
      if (deps.now() >= deadline)
        return `${path === '' ? 'The app' : path} did not answer below ${String(FIRST_FAILING_STATUS)} before the start's time ran out${last === null ? '' : ` (it answered ${String(last)})`}`;
      await delay(PROBE_EVERY_MS, undefined, { signal }).catch(() => undefined);
    }
  }
  return null;
}
