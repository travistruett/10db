import { z } from 'zod';

/** What names one hook as written: a sha256 of its event, its matcher and the whole hook object. */
export const HookHash = z.string().regex(/^[0-9a-f]{64}$/);
export type HookHash = z.infer<typeof HookHash>;

/**
 * One hook a project's `.claude/settings.json` declares, at `hooks[event][i].hooks[j]`, as the approval card
 * shows it. `hash` covers the event, the matcher and the whole hook object, so any edit asks again.
 */
export const HookReview = z.object({
  hash: HookHash,
  event: z.string().min(1),
  /** The group's matcher; empty when the group has none. */
  matcher: z.string(),
  /** The hook's `type`: `command`, `prompt`, `http` or another Claude Code adds. */
  type: z.string(),
  /**
   * The whole hook object as JSON with its keys sorted: everything the approval covers, its headers, shell
   * or tool input included, not only the command, prompt or URL it runs.
   */
  shown: z.string(),
  /** True when 10db's guard owns the event, so the hook can't run in a sandboxed session. */
  owned: z.boolean(),
});
export type HookReview = z.infer<typeof HookReview>;

/** A hook the builder approved in a project, as Settings › Trust lists it. */
export const ApprovedHookDto = z.object({
  hash: HookHash,
  event: z.string(),
  /** The group's matcher; empty when the group had none. */
  matcher: z.string(),
  /** The whole hook as its approval card showed it when approved. */
  summary: z.string(),
});
export type ApprovedHookDto = z.infer<typeof ApprovedHookDto>;

/**
 * A hook the builder chose to keep off in a project until it changes, as Settings › Trust lists it. It never
 * runs there while kept off, approved or not.
 */
export const KeptOffHookDto = z.object({
  hash: HookHash,
  event: z.string(),
  /** The group's matcher; empty when the group had none. */
  matcher: z.string(),
  /** The whole hook as its card showed it when kept off. */
  summary: z.string(),
  /** The same hook is approved too: its approval must be removed before Ask Again. */
  approved: z.boolean(),
});
export type KeptOffHookDto = z.infer<typeof KeptOffHookDto>;

/** The options on a project's hook approval card. */
export const HookApprovalChoice = {
  AllowAll: 'allow-all',
  AllowSelected: 'allow-selected',
  NotNow: 'not-now',
  /** The ticked hooks stay off in this project's sandboxed sessions, and stop asking, until one changes. */
  KeepOff: 'keep-off-until-changed',
  /** The one answer of a card that lists only hooks no answer can run: the builder has seen them. */
  Acknowledge: 'acknowledge',
} as const;
export type HookApprovalChoice = (typeof HookApprovalChoice)[keyof typeof HookApprovalChoice];

/** The `detail` key of a hook approval card; it holds a `HookApprovalDetail`. */
export const HOOK_APPROVAL_DETAIL = 'hookApproval';

/** The hooks a card asks about, and the ones it lists as unable to run in a sandboxed session. */
export const HookApprovalDetail = z.object({
  pending: z.array(HookReview),
  leftOut: z.array(HookReview),
});
export type HookApprovalDetail = z.infer<typeof HookApprovalDetail>;
