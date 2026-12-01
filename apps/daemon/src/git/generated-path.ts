/**
 * Whether `file` is the generated path `path` names: a path ending in `/` is a folder and holds
 * every file under it, any other path is one file and only itself.
 */
export function within(path: string, file: string): boolean {
  return path.endsWith('/') ? file.startsWith(path) : file === path;
}
