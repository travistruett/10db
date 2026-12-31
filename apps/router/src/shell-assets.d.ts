// The review shell's three files and the build they are part of, made by `scripts/build-shell.ts`, which the
// Worker's bundle resolves this name to.
declare module '10db:shell-assets' {
  import type { RouterBuild } from '@10db/contracts';
  export const SHELL_HTML: string;
  export const SHELL_CSS: string;
  export const SHELL_JS: string;
  export const ROUTER_BUILD: RouterBuild;
}
