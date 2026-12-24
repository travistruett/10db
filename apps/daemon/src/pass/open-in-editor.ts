import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import {
  ConflictError,
  EditorApp,
  InvalidError,
  PassCopyState,
  UpstreamError,
  type PassId,
} from '@10db/contracts';
import { getPass, type DbReader } from '@10db/db';
import { z } from 'zod';
import { passCheckout } from '../delivery';
import type { RunOpen } from '../takeover';

// Open in Editor opens a pass's copy, or the one a task's work stands in, in the builder's editor, with `open -a`
// as Open in Terminal does. The webview has no capability for it.

/** How long `open` may take to hand the folder to the app. */
const OPEN_TIMEOUT_MS = 30_000;

/** How long `plutil` or `mdfind` may take to answer. */
const LOOKUP_TIMEOUT_MS = 10_000;

/** The editors the default may name, in the order the first installed is taken. */
const EDITORS: readonly {
  readonly setting: EditorApp;
  readonly name: string;
  readonly bundleIds: readonly string[];
}[] = [
  { setting: EditorApp.Cursor, name: 'Cursor', bundleIds: ['com.todesktop.230313mzl4w4u92'] },
  { setting: EditorApp.VsCode, name: 'Visual Studio Code', bundleIds: ['com.microsoft.VSCode'] },
  { setting: EditorApp.Zed, name: 'Zed', bundleIds: ['dev.zed.Zed'] },
  { setting: EditorApp.Windsurf, name: 'Windsurf', bundleIds: ['com.exafunction.windsurf'] },
  {
    setting: EditorApp.Sublime,
    name: 'Sublime Text',
    bundleIds: ['com.sublimetext.4', 'com.sublimetext.3'],
  },
  { setting: EditorApp.Nova, name: 'Nova', bundleIds: ['com.panic.Nova'] },
  { setting: EditorApp.BBEdit, name: 'BBEdit', bundleIds: ['com.barebones.bbedit'] },
];

const FINDER = 'Finder';

const runWithExecFile: RunOpen = (file, args, options) =>
  promisify(execFile)(file, [...args], options);

/** A file of the folder to open in it, at a line where the editor can go there. */
export interface OpenFile {
  readonly path: string;
  readonly line?: number;
}

/** Opens a folder in an app, or one file of it with the folder as the workspace where the editor can. */
export type FolderOpener = (
  app: string,
  folder: string,
  signal: AbortSignal,
  file?: OpenFile,
) => Promise<void>;

/**
 * The editors whose own command line opens a folder as the workspace and goes to a file's line in it, at
 * `Contents/Resources/app/bin/<cli>` inside the app; and their URL scheme, for when that command is missing.
 */
const LINE_EDITORS: Readonly<Record<string, { readonly cli: string; readonly scheme: string }>> = {
  Cursor: { cli: 'cursor', scheme: 'cursor' },
  'Visual Studio Code': { cli: 'code', scheme: 'vscode' },
  Windsurf: { cli: 'windsurf', scheme: 'windsurf' },
};

/** The app's command line, in /Applications or ~/Applications; null when neither holds it. */
function editorCli(app: string, cli: string, home: string): string | null {
  for (const root of ['/Applications', join(home, 'Applications')]) {
    const path = join(root, `${app}.app`, 'Contents', 'Resources', 'app', 'bin', cli);
    if (existsSync(path)) return path;
  }
  return null;
}

/**
 * The command that opens `folder` (and `file` in it) in `app`: an editor with a command line opens the folder
 * and goes to the file's line in that window; without one, its URL scheme goes to the line; any other editor gets
 * the file, or the folder, from `open -a`.
 */
export function openCommand(
  app: string,
  folder: string,
  file: OpenFile | undefined,
  home: string = homedir(),
): { readonly command: string; readonly args: readonly string[] } {
  const editor = LINE_EDITORS[app];
  if (file === undefined) return { command: '/usr/bin/open', args: ['-a', app, folder] };
  const at = `${file.path}:${String(file.line ?? 1)}`;
  if (editor !== undefined) {
    const cli = editorCli(app, editor.cli, home);
    if (cli !== null) return { command: cli, args: [folder, '--goto', at] };
    // `#` and `?` are part of a file name here, not a fragment or a query; the `:line` stays as it is.
    const encoded = file.path.split('/').map(encodeURIComponent).join('/');
    return {
      command: '/usr/bin/open',
      args: [`${editor.scheme}://file${encoded}:${String(file.line ?? 1)}`],
    };
  }
  return { command: '/usr/bin/open', args: ['-a', app, file.path] };
}

/** Opens `folder` (or a file in it) in the app; a failure says which app and where to choose another. */
export function createFolderOpener(run: RunOpen = runWithExecFile): FolderOpener {
  return async (app, folder, signal, file) => {
    const { command, args } = openCommand(app, folder, file);
    try {
      await run(command, args, { signal, timeout: OPEN_TIMEOUT_MS });
    } catch (error) {
      // An aborted open is 10db stopping, not the app failing.
      if (signal.aborted) throw error;
      if (!existsSync(folder)) {
        throw new UpstreamError("The copy's folder isn't there to open.");
      }
      throw new UpstreamError(
        `${app} isn't installed or didn't open. Choose another in Settings › Sessions.`,
      );
    }
  };
}

export interface EditorLookup {
  /** The bundle id Launch Services opens `public.source-code` with; null when it can't say. */
  defaultForSourceCode(): Promise<string | null>;
  /** Whether the app is installed: found by any of its bundle ids, or by name in an Applications folder. */
  installed(bundleIds: readonly string[], name: string): Promise<boolean>;
}

/** The app name `open -a` takes for the setting. */
export async function chooseEditor(setting: EditorApp, lookup: EditorLookup): Promise<string> {
  if (setting !== EditorApp.Default) {
    if (setting === EditorApp.Finder) return FINDER;
    const chosen = EDITORS.find((editor) => editor.setting === setting);
    // Every setting but `default` and Finder is in the list; Finder is the safe answer if one is not.
    return chosen?.name ?? FINDER;
  }
  const handler = await lookup.defaultForSourceCode();
  // Launch Services stores bundle ids lowercased.
  const lowered = handler?.toLowerCase();
  const named = EDITORS.find(
    (editor) =>
      lowered !== undefined && editor.bundleIds.some((id) => id.toLowerCase() === lowered),
  );
  if (named) return named.name;
  for (const editor of EDITORS) {
    if (await lookup.installed(editor.bundleIds, editor.name)) return editor.name;
  }
  return FINDER;
}

const LAUNCH_SERVICES_PLIST = [
  'Library',
  'Preferences',
  'com.apple.LaunchServices',
  'com.apple.launchservices.secure.plist',
];

/** `plutil -convert json` of the Launch Services preferences: only the handlers are read. */
const LaunchServicesPreferences = z.object({
  LSHandlers: z
    .array(
      z.object({
        LSHandlerContentType: z.string().optional(),
        LSHandlerRoleAll: z.string().optional(),
        LSHandlerRoleEditor: z.string().optional(),
        LSHandlerRoleViewer: z.string().optional(),
      }),
    )
    .default([]),
});

const SOURCE_CODE_TYPES = ['public.source-code', 'public.plain-text'];

/** Asks Launch Services and Spotlight, at each call; nothing is cached and nothing is shown to the builder. */
export function createEditorLookup(
  home: string = homedir(),
  run: (file: string, args: readonly string[]) => Promise<string> = async (file, args) =>
    (await promisify(execFile)(file, [...args], { timeout: LOOKUP_TIMEOUT_MS })).stdout,
): EditorLookup {
  return {
    async defaultForSourceCode() {
      try {
        const out = await run('/usr/bin/plutil', [
          '-convert',
          'json',
          '-o',
          '-',
          join(home, ...LAUNCH_SERVICES_PLIST),
        ]);
        const { LSHandlers } = LaunchServicesPreferences.parse(JSON.parse(out));
        for (const type of SOURCE_CODE_TYPES) {
          const handler = LSHandlers.find((h) => h.LSHandlerContentType === type);
          const id =
            handler?.LSHandlerRoleAll ??
            handler?.LSHandlerRoleEditor ??
            handler?.LSHandlerRoleViewer;
          if (id !== undefined) return id;
        }
        return null;
      } catch {
        // No readable preferences: the choice falls to the first editor installed.
        return null;
      }
    },
    async installed(bundleIds, name) {
      try {
        const query = bundleIds.map((id) => `kMDItemCFBundleIdentifier == '${id}'`).join(' || ');
        if ((await run('/usr/bin/mdfind', [query])).trim().length > 0) return true;
      } catch {
        // Spotlight off or unanswering: the Applications folders still say.
      }
      return [join('/Applications', `${name}.app`), join(home, 'Applications', `${name}.app`)].some(
        (path) => existsSync(path),
      );
    },
  };
}

export interface OpenInEditorDeps {
  readonly db: DbReader;
  readonly setting: () => EditorApp;
  readonly lookup: EditorLookup;
  readonly opener: FolderOpener;
}

const NOT_STANDING: ReadonlySet<PassCopyState> = new Set([
  PassCopyState.Making,
  PassCopyState.Retiring,
  PassCopyState.Gone,
]);

/** A file of the copy to open, and the line to go to, where the editor can. */
export interface EditorTarget {
  readonly path: string;
  readonly line?: number;
}

/**
 * Opens the pass's copy in the builder's editor, or one file of it (`fileInCopy`, refused with 400 outside
 * the copy); refused (409) while no copy stands.
 */
export async function openPassInEditor(
  deps: OpenInEditorDeps,
  passId: PassId,
  signal: AbortSignal,
  target?: EditorTarget,
): Promise<void> {
  const pass = getPass(deps.db, passId);
  // A failed cut or install removed its folder; a failed app or setup left the copy standing.
  if (
    NOT_STANDING.has(pass.copy.state) ||
    pass.copy.folder === null ||
    (pass.copy.state === PassCopyState.Failed && !existsSync(pass.copy.folder))
  ) {
    throw new ConflictError("The pass's copy isn't there to open.");
  }
  // Taken before the lookup waits: a copy retired meanwhile must not turn this into Your folder.
  const folder = passCheckout(deps.db, pass);
  const file = target === undefined ? null : fileInCopy(folder, target.path);
  const app = await chooseEditor(deps.setting(), deps.lookup);
  if (file === null || target === undefined) await deps.opener(app, folder, signal);
  else
    await deps.opener(app, folder, signal, {
      path: file,
      ...(target.line === undefined ? {} : { line: target.line }),
    });
}

/** Opens the folder a task's work stands in, in the builder's editor; refused (409) while none does. */
export async function openTaskFolderInEditor(
  deps: Omit<OpenInEditorDeps, 'db'>,
  folder: string | null,
  signal: AbortSignal,
): Promise<void> {
  if (folder === null) throw new ConflictError('The task has no copy of its own to open.');
  await deps.opener(await chooseEditor(deps.setting(), deps.lookup), folder, signal);
}

/**
 * The absolute path of `path` inside `folder`, by its words alone (no disk read): a relative path to something
 * below the folder, with no `..` step. Anything else is refused (400).
 */
export function pathInFolder(folder: string, path: string): string {
  const outside = () => new InvalidError("The file must be a path inside the pass's copy.");
  const steps = path.split(/[\\/]/);
  if (path === '' || isAbsolute(path) || steps.includes('..')) throw outside();
  const root = resolve(folder);
  const file = resolve(root, path);
  if (file === root || !file.startsWith(`${root}${sep}`)) throw outside();
  return file;
}

/**
 * The file to open: `pathInFolder`, and the file must exist and, a link followed, stay inside the copy's real
 * path. Outside the copy is 400, a file that is gone is 409.
 */
export function fileInCopy(folder: string, path: string): string {
  const file = pathInFolder(folder, path);
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    throw new ConflictError("That file isn't in the copy anymore.");
  }
  if (!real.startsWith(`${realpathSync(resolve(folder))}${sep}`))
    throw new InvalidError("The file must be a path inside the pass's copy.");
  return file;
}
