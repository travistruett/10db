import { OPEN_PASS_STATES, PassCopyState } from '@10db/contracts';
import { getProject, listLivePasses, type DbReader } from '@10db/db';

// The browser origins that are 10db's own dev UI. A pass on 10db runs the dev UI in its copy on a port
// 10db picked, so that origin is the dev UI too, and only while its pass is live.

/**
 * The configured dev UI origin and the app origin of each live pass copy of a project whose app
 * address has that origin. Read at each call, so a pass that closes leaves it at once.
 */
export function devUiOrigins(db: DbReader, configured: string | null): ReadonlySet<string> {
  const origins = new Set<string>();
  if (configured === null) return origins;
  origins.add(configured);
  for (const pass of listLivePasses(db)) {
    if (!OPEN_PASS_STATES.includes(pass.state)) continue;
    if (pass.copy.state !== PassCopyState.Ready || pass.copy.appUrl === null) continue;
    const { appUrl } = getProject(db, pass.projectId);
    if (appUrl === null || URL.parse(appUrl)?.origin !== configured) continue;
    const origin = URL.parse(pass.copy.appUrl)?.origin;
    if (origin !== undefined) origins.add(origin);
  }
  return origins;
}
