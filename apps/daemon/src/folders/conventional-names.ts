/**
 * The names a repository gives a project's three app commands: a make target, else a package script. `down`,
 * `dev` and `start` are never taken: `down` stops the builder's own stack, and a dev server never returns.
 */
export const CONVENTIONAL_NAMES = {
  appStartCommand: { targets: ['up', 'dev-up'], scripts: ['up', 'dev:up'] },
  devLoginCommand: { targets: ['dev-login'], scripts: ['dev-login', 'dev:login'] },
  copyTeardownCommand: { targets: ['copy-teardown'], scripts: ['copy-teardown', 'copy:teardown'] },
} as const satisfies Record<
  string,
  { readonly targets: readonly string[]; readonly scripts: readonly string[] }
>;
