import { z } from 'zod';

export const SHARE_PORT_DEFAULT = 4319;

/** The port a project's app is shown on over the tailnet, beside the share port. */
export const PREVIEW_PORT_DEFAULT = 4320;

/** Tailscale Funnel's ports; 443 also holds the builder's own serve config. Share refuses them. */
export const FUNNEL_PORTS = [443, 8443, 10000] as const;

export const SharingState = {
  Off: 'off',
  SettingUp: 'setting_up',
  Ready: 'ready',
  Paused: 'paused',
} as const;
export type SharingState = (typeof SharingState)[keyof typeof SharingState];

export const SharingStep = {
  Installed: 'installed',
  Connected: 'connected',
  Untagged: 'untagged',
  Https: 'https',
  Certificate: 'certificate',
  Shared: 'shared',
  /** The preview port's own mapping, after the share port's. */
  PagesShared: 'pages_shared',
} as const;
export type SharingStep = (typeof SharingStep)[keyof typeof SharingStep];

export const SharingStepStatus = {
  Ok: 'ok',
  Waiting: 'waiting',
  Failed: 'failed',
  Todo: 'todo',
} as const;
export type SharingStepStatus = (typeof SharingStepStatus)[keyof typeof SharingStepStatus];

export const SharingStepDto = z.object({
  step: z.enum(SharingStep),
  status: z.enum(SharingStepStatus),
  /** A path, a version, the tailnet name or a certificate's expiry. */
  detail: z.string().nullable(),
  /** The CLI's stderr or 10db's reason, verbatim, for a failed or waiting step. */
  error: z.string().nullable(),
});
export type SharingStepDto = z.infer<typeof SharingStepDto>;

export const SharingStatusDto = z.object({
  state: z.enum(SharingState),
  /** `sharing.enabled`. */
  enabled: z.boolean(),
  port: z.int().min(1024).max(65535),
  /** The port a project's app answers on over the tailnet (`sharing.previewPort`). */
  previewPort: z.int().min(1024).max(65535).default(PREVIEW_PORT_DEFAULT),
  /** `Self.DNSName` without its trailing dot; never stored. */
  fqdn: z.string().nullable(),
  login: z.string().nullable(),
  /** The builder pressed Get Certificate for this name (`sharing.certificateFor`). */
  certificateRequested: z.boolean(),
  /** A probe passed for this name, so it is already in the logs. */
  certificateExists: z.boolean(),
  /** `https://<fqdn>:<port>` once Ready. */
  url: z.string().nullable(),
  /** `<command> (pid <n>)` when the share port is taken by another process. */
  portHolder: z.string().nullable(),
  /** In `SharingStep` order; empty while the CLI isn't found. */
  steps: z.array(SharingStepDto),
  /** `sharing.stayReachable`: keep-awake holds the Mac awake while sharing is enabled. */
  stayReachable: z.boolean().default(false),
});
export type SharingStatusDto = z.infer<typeof SharingStatusDto>;

export const PutSharingBody = z.object({
  enabled: z.boolean(),
  port: z.int().min(1024).max(65535).optional(),
  previewPort: z.int().min(1024).max(65535).optional(),
});
export type PutSharingBody = z.infer<typeof PutSharingBody>;

/**
 * `POST /projects/:projectId/preview/session`: where in the app the session opens. One leading slash, so the
 * answer is a path on the preview host and never another site (`//host` and `/\host` are both refused).
 */
export const PreviewSessionBody = z.object({
  route: z
    .string()
    .max(2048)
    .regex(/^\/(?![/\\])[^\\]*$/, 'a path with one leading slash')
    .refine((route) => !route.split('').some((ch) => ch.charCodeAt(0) < 0x20 || ch === '\u007f'), {
      message: 'a path with no control characters',
    })
    .default('/'),
});
export type PreviewSessionBody = z.infer<typeof PreviewSessionBody>;

/** The address that opens the session once: valid for 30 seconds and for one use. */
export const PreviewSessionDto = z.object({
  url: z.string(),
  expiresAt: z.iso.datetime(),
});
export type PreviewSessionDto = z.infer<typeof PreviewSessionDto>;

/** `PUT /sharing/stay-reachable`, from the window on this Mac only. */
export const StayReachableBody = z.object({ enabled: z.boolean() });
export type StayReachableBody = z.infer<typeof StayReachableBody>;

/**
 * `GET /sharing/power`: what this Mac does after a restart. `fileVault` is null when it couldn't be read.
 * `restartsAfterPowerFailure` is null when the Mac has no such setting (a laptop) or it couldn't be read;
 * `restartUnreadable` tells the two apart.
 */
export const PowerFactsDto = z.object({
  fileVault: z.boolean().nullable(),
  restartsAfterPowerFailure: z.boolean().nullable(),
  /**
   * True when `pmset` couldn't run, failed or timed out, printed an `autorestart` value other than 0 or
   * 1, or the daemon isn't on macOS. Null `restartsAfterPowerFailure` with this false: no such setting.
   */
  restartUnreadable: z.boolean().default(false),
});
export type PowerFactsDto = z.infer<typeof PowerFactsDto>;
