import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  ConflictError,
  EditorApp,
  PassCopyState,
  UpstreamError,
  type PassId,
} from '@10db/contracts';
import { getPass, type DbReader } from '@10db/db';
import { z } from 'zod';
import { passCheckout } from '../delivery';
import type { RunOpen } from '../takeover';

// Spec §8: Open in Editor opens a pass's copy in the builder's editor, with `open -a` as Open in
// Terminal does. The webview has no capability for it.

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

export type FolderOpener = (app: string, folder: string, signal: AbortSignal) => Promise<void>;

/** Opens `folder` in the app with `/usr/bin/open -a`; a failure says which app and where to choose another. */
export function createFolderOpener(run: RunOpen = runWithExecFile): FolderOpener {
  return async (app, folder, signal) => {
    try {
      await run('/usr/bin/open', ['-a', app, folder], { signal, timeout: OPEN_TIMEOUT_MS });
    } catch (error) {
      // An aborted open is 10db stopping, not the app failing.
      if (signal.aborted) throw error;
      if (!existsSync(folder)) {
        throw new UpstreamError("The pass's copy folder isn't there to open.");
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

/** Opens the pass's copy in the builder's editor; refused (409) while no copy stands. */
export async function openPassInEditor(
  deps: OpenInEditorDeps,
  passId: PassId,
  signal: AbortSignal,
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
  const app = await chooseEditor(deps.setting(), deps.lookup);
  await deps.opener(app, folder, signal);
}
