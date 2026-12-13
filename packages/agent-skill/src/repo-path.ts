import { TendbError } from './errors';

/**
 * A file as the repository names it, which is how an area glob reads it. Only its spelling is judged: a
 * leading `./` is dropped, and anything git would never print is refused rather than normalised. `takes`
 * names what was given the path, to open the refusal.
 */
export function repoPath(given: string, takes: string): string {
  const path = given.replace(/^(\.\/)+/, '');
  if (
    /^[A-Za-z]:\//.test(path) ||
    /[\\\p{Cc}]/u.test(path) ||
    path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  )
    throw new TendbError(
      `${takes} takes a path inside the repository as git prints it (relative, parts joined by /, none empty, . or ..), not ${JSON.stringify(given)}`,
    );
  return path;
}
