import { keptRoute, type AppUrl } from '@10db/contracts';

// Which routes the browser may load is one rule, shared with the 10db-task CLI: it lives in contracts
// (`page-routes.ts`).
export { keptRoute, pageAreaRoutes } from '@10db/contracts';

/**
 * The page area route `url` is, when the browser is on the app's own origin; null for another
 * origin, a non-page path or an unparseable address. A story step counts as landed only on one.
 */
export function landedRoute(
  appUrl: AppUrl,
  url: string,
  areaRoutes: readonly string[],
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== appUrl) return null;
  // An app that redirects to a trailing slash (Next's trailingSlash) is still on the same page.
  const path = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/$/, '') : parsed.pathname;
  return keptRoute(areaRoutes, path + parsed.search);
}
