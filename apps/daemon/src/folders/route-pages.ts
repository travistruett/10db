import { posix } from 'node:path';
import { addressOf, globReaches, isPageFile, type FileRouteApp } from './area-candidates';

// Workbench setup: which page files of a framework app are screens of their own beyond its route
// folders, which screens are none, and why a page has no address.

/**
 * Why a page area with these globs has no route, in words for the builder: the values its address
 * needs, when every page file it holds is below a `[x]` folder, else that there is no single one.
 */
export function noRouteReason(globs: readonly string[], files: readonly string[]): string {
  const values = files
    .filter((file) => isPageFile(file) && globs.some((glob) => globReaches(file, glob)))
    .map((file) => file.split('/').filter((part) => part.startsWith('[')));
  const [fewest = []] = values.sort((a, b) => a.length - b.length);
  const why =
    fewest.length > 0
      ? `Needs a value for ${fewest.join(' and ')} in its address`
      : '10db found no single address for it';
  return `${why}; set one in Settings › Areas and Hazards.`;
}

/** Marks JSX a page renders: a closing tag, a self-closing tag or a fragment. Never a type's `<…>`. */
const RENDERS = /<\/[A-Za-z]|\/>|<>/u;
const REDIRECTS = /\b(?:permanentRedirect|redirect)\s*\(/u;

/** Whether a page file only sends the browser elsewhere: it calls `redirect(` and renders nothing. */
export function isRedirectOnly(text: string): boolean {
  return REDIRECTS.test(text) && !RENDERS.test(text);
}

/**
 * The index pages of an app with file routes: the `page.*` directly in its route folder and in each
 * folder passed through to a screen, with the path each shows (`/` for a top group's), when one path
 * shows it (`addressOf`). They are no screen folder's.
 */
export function indexPageFiles(
  files: readonly string[],
  app: FileRouteApp,
): { file: string; route?: string }[] {
  const folders = app.layoutFolders.filter(
    (f) => f === app.routes || f.startsWith(`${app.routes}/`),
  );
  return files.flatMap((file) => {
    const folder = posix.dirname(file) === '.' ? '' : posix.dirname(file);
    if (!isPageFile(file) || !folders.includes(folder)) return [];
    const route = addressOf(
      folder
        .slice(app.routes.length + 1)
        .split('/')
        .filter((name) => name !== ''),
    );
    return [route === undefined ? { file } : { file, route }];
  });
}
