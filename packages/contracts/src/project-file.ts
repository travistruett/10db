import { z } from 'zod';
import { AppUrl } from './app-url';
import { CopyProfile } from './copy-profile';
import { COPY_ID_VARIABLE } from './local-copy';
import { action } from './project-file-action';

// A project's committed `10db.json` names the commands for its app, its sign-in and its copies. What it
// names wins over the same command in Settings; what it leaves out comes from Settings.

export const PROJECT_FILE_NAME = '10db.json';
export const PROJECT_FILE_MAX_BYTES = 64 * 1024;

const PORT_PLACEHOLDER = '${PORT}';
const COPY_ID_PLACEHOLDER = `\${${COPY_ID_VARIABLE}}`;

/** An app action's `url` with a copy's own port and id written in. */
export function fillProjectFileUrl(
  url: string,
  copy: { readonly port: number; readonly copyId: string },
): string {
  return url
    .replaceAll(PORT_PLACEHOLDER, String(copy.port))
    .replaceAll(COPY_ID_PLACEHOLDER, copy.copyId);
}

/** Where a copy's app answers: an address that differs per copy, so no two copies share one. */
const CopyUrl = z
  .string()
  .refine(
    (url) => url.includes(PORT_PLACEHOLDER) || url.includes(COPY_ID_PLACEHOLDER),
    `A url names ${PORT_PLACEHOLDER} or ${COPY_ID_PLACEHOLDER}, so each copy has its own address`,
  )
  .refine(
    (url) =>
      AppUrl.safeParse(fillProjectFileUrl(url, { port: 40_000, copyId: '0123456789ab' })).success,
    `A url is an address on this Mac with no path, such as http://localhost:${PORT_PLACEHOLDER}`,
  );

export const ProjectFileActions = z.strictObject({
  setup: z.strictObject({ ...action, holdAgent: z.boolean().default(false) }).optional(),
  app: z.strictObject({ ...action, url: CopyUrl.optional() }).optional(),
  signIn: z.strictObject(action).optional(),
  teardown: z.strictObject(action).optional(),
});
export type ProjectFileActions = z.infer<typeof ProjectFileActions>;

const ProjectFile = z.strictObject({
  /** An editor's pointer to a JSON schema; 10db does not read it. */
  $schema: z.string().optional(),
  actions: ProjectFileActions,
  /** How a copy runs the app in Docker Compose. */
  copy: CopyProfile.optional(),
});

/** The top-level keys the file may hold; any other makes the whole file unusable. */
export const PROJECT_FILE_KEYS: readonly string[] = ProjectFile.keyof().options;

/** Where the actions a snapshot holds come from: origin's base branch, or the builder's own pull request or commit. */
export const ProjectFileFrom = { Base: 'base', Proposed: 'proposed' } as const;
export type ProjectFileFrom = (typeof ProjectFileFrom)[keyof typeof ProjectFileFrom];

/** The commit that adds the file, while the base branch has none. */
export const ProjectFileProposal = z.object({
  sha: z.string(),
  /** The pull request that proposes it; null for a commit landed in the folder. */
  url: z.string().nullable(),
  /** The commit changes `10db.json` alone, so copies cut at the base may run it before it merges. */
  onlyFile: z.boolean(),
});
export type ProjectFileProposal = z.infer<typeof ProjectFileProposal>;

/** The committed file as last read: its actions, or why none of it can be used. */
export const ProjectFileSnapshot = z.object({
  actions: ProjectFileActions,
  /** The copy profile the file names; null when it names none. */
  copy: CopyProfile.nullable().default(null),
  /** A sentence saying why the file is not used; null when it is. */
  problem: z.string().nullable(),
  from: z.enum(ProjectFileFrom).default(ProjectFileFrom.Base),
  proposal: ProjectFileProposal.nullable().default(null),
  /**
   * When a setup run last proved these commands: a copy started the app, loaded its first page and left nothing
   * behind. Null when none has.
   */
  provedAt: z.string().nullable().default(null),
});
export type ProjectFileSnapshot = z.infer<typeof ProjectFileSnapshot>;

/** A snapshot of a file 10db cannot use: Settings stays in charge of every action. */
export function unusableProjectFile(problem: string): ProjectFileSnapshot {
  return {
    actions: {},
    copy: null,
    problem,
    from: ProjectFileFrom.Base,
    proposal: null,
    provedAt: null,
  };
}

export function parseProjectFile(text: string): ProjectFileSnapshot {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return unusableProjectFile('It is not valid JSON.');
  }
  const parsed = ProjectFile.safeParse(json);
  if (parsed.success)
    return {
      actions: parsed.data.actions,
      copy: parsed.data.copy ?? null,
      problem: null,
      from: ProjectFileFrom.Base,
      proposal: null,
      provedAt: null,
    };
  const issue = parsed.error.issues[0];
  const at = issue === undefined || issue.path.length === 0 ? 'the top' : issue.path.join('.');
  return unusableProjectFile(`At ${at}: ${issue?.message ?? 'it is not what 10db reads'}.`);
}

/** A project's app commands and whether its copies run the app. */
export const AppCommandSettings = z.object({
  appStartCommand: z.string().nullable(),
  devLoginCommand: z.string().nullable(),
  copyTeardownCommand: z.string().nullable(),
  copiesRunApp: z.boolean(),
});
export type AppCommandSettings = z.infer<typeof AppCommandSettings>;

/**
 * Whether the file by itself turns copies running the app on. A copy profile does. A file that names the app does
 * once something cleans up after a copy: a teardown to run, or a proof that a copy leaves nothing behind.
 */
export function fileRunsCopies(
  file: Pick<ProjectFileSnapshot, 'actions' | 'copy' | 'provedAt'>,
  copyTeardownCommand: string | null,
): boolean {
  if (file.copy !== null) return true;
  return file.actions.app !== undefined && (copyTeardownCommand !== null || file.provedAt !== null);
}

/**
 * What a project runs: each command the file names, else the one in Settings. A copy profile's teardown is the
 * copy's.
 */
export function overlayProjectFile(
  stored: AppCommandSettings,
  snapshot: ProjectFileSnapshot,
): AppCommandSettings {
  const { app, signIn, teardown } = snapshot.actions;
  const copyTeardownCommand =
    snapshot.copy?.teardown.command ?? teardown?.command ?? stored.copyTeardownCommand;
  return {
    appStartCommand: app?.command ?? stored.appStartCommand,
    devLoginCommand: signIn?.command ?? stored.devLoginCommand,
    copyTeardownCommand,
    copiesRunApp: stored.copiesRunApp || fileRunsCopies(snapshot, copyTeardownCommand),
  };
}

/** A project's `10db.json` beside what Settings itself holds, which the file does not change. */
export const ProjectRepoFileDto = ProjectFileSnapshot.extend({ settings: AppCommandSettings });
export type ProjectRepoFileDto = z.infer<typeof ProjectRepoFileDto>;
