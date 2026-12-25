/**
 * The app settings of a project that hold what a command printed or a hook as written, by the prefix of their keys.
 * What writes one builds its key from here, so `copyWithoutSecrets` clears the same rows.
 */
export const SettingPrefix = {
  /** The last run of one of a project's app commands; its `output` is what the command printed. */
  CommandRun: 'command-run:',
  /** A project's failed picture sign-in; its `tail` is what the command printed. */
  FailedSignIn: 'pictures-sign-in.',
  /** The hooks approved in a project, by hash; a `summary` is the whole hook. */
  HookApprovals: 'trust.hook-approvals.',
  /** The hooks kept off in a project, in the same shape. */
  HookRefusals: 'trust.hook-refusals.',
} as const;
