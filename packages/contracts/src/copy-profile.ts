import { z } from 'zod';
import type { CopyId, CopyName } from './local-copy';
import { action } from './project-file-action';

// A project whose copies run their app in Docker Compose names the stack in `10db.json`'s `copy`
// section. 10db builds the start and sign-in commands from it, and starts each copy's stack under the
// copy's own name so no two copies, and not the builder's own stack, share one.

/** Names the compose project a copy's stack runs as; set in a copy's commands and unset elsewhere. */
export const COMPOSE_PROJECT_VARIABLE = 'TENDB_COMPOSE_PROJECT';

/** A path inside the copy: relative, never above it, and with nothing a shell would read in it. */
const RepoPath = z
  .string()
  .min(1)
  .refine((path) => !path.startsWith('/'), 'A path is relative to the project folder')
  .refine((path) => !path.split('/').includes('..'), 'A path stays inside the project folder')
  .refine(
    (path) => !/[\s'"$`\\]/.test(path),
    'A path has no spaces, quotes, $, backticks or backslashes',
  );

const ServiceName = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/, 'A service name is letters, digits, _, . and -');

const HealthPath = z.string().regex(/^\/[^\s]*$/, 'A health path starts with / and has no spaces');

export const CopyProfile = z.strictObject({
  compose: z.strictObject({
    files: z.array(RepoPath).min(1).max(8),
    envFile: RepoPath.optional(),
    /** The service that publishes the app, and the container port it listens on. */
    web: z.strictObject({ service: ServiceName, port: z.int().min(1).max(65_535) }),
    /** Paths on the app that answer once it is up. */
    health: z.array(HealthPath).max(4).default([]),
  }),
  /** Runs in the copy before the stack starts. */
  prepare: z.strictObject(action).optional(),
  /** Runs inside the named service to sign the browser's account in. */
  signIn: z.strictObject({ ...action, service: ServiceName }).optional(),
  /** Removes what lives outside the stack; the stack itself is removed by its labels. */
  teardown: z.strictObject(action),
});
export type CopyProfile = z.infer<typeof CopyProfile>;

/** The compose project a copy's stack runs as: the copy's readable name, else one made from its id. */
export function composeProjectFor(copyId: CopyId, name: CopyName | null): string {
  return name ?? `10db-${copyId}`;
}

const inOwnShell = (command: string): string => `sh -c '${command.replaceAll("'", "'\\''")}'`;

/** `docker compose` for the copy's stack, with the profile's files, in the copy's folder. */
function composeCommand(profile: CopyProfile): string {
  const { files, envFile } = profile.compose;
  return [
    'docker compose -p "$TENDB_COMPOSE_PROJECT" --project-directory "$PWD"',
    ...(envFile === undefined ? [] : [`--env-file '${envFile}'`]),
    ...files.map((file) => `-f '${file}'`),
  ].join(' ');
}

/** What starts a copy's app: its prepare command, then the stack up under the copy's name. */
export function profileStartCommand(profile: CopyProfile): string {
  return [
    `: "\${${COMPOSE_PROJECT_VARIABLE}:?10db names each copy stack; this runs only in a copy}"`,
    ...(profile.prepare === undefined ? [] : [inOwnShell(profile.prepare.command)]),
    `${composeCommand(profile)} up -d --remove-orphans`,
  ].join(' && ');
}

/** What signs in, run inside the profile's sign-in service; null when the profile names none. */
export function profileSignInCommand(profile: CopyProfile): string | null {
  const { signIn } = profile;
  if (signIn === undefined) return null;
  const told = ['TENDB_APP_URL', 'TENDB_COPY_ID', 'TENDB_COPY_NAME', 'TENDB_PLACE', 'PORT'];
  return `${composeCommand(profile)} exec -T ${told.map((name) => `-e ${name}`).join(' ')} ${signIn.service} ${inOwnShell(signIn.command)}`;
}
