// The review shell's three files, built from `src/shell/` by `scripts/build-shell.ts`, which the Worker's
// bundle resolves this name to.
declare module '10db:shell-assets' {
  export const SHELL_HTML: string;
  export const SHELL_CSS: string;
  export const SHELL_JS: string;
}
