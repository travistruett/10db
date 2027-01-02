import {
  CopyId,
  PickArrived,
  PickRemoved,
  PreviewHeard,
  PreviewShowComposer,
  TaskId,
  type ProjectId,
} from '@10db/contracts';
import { z } from 'zod';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { hostIsRemote } from '../hosts/remote-host';
import { readStored } from '../shell/read-stored';
import { isTauri } from './tauri';

// Pick on Page spec §2, §5: the main window's side of the Preview window. It opens the preview with the
// picker it bundles, and takes what the shell emits from it; each payload is parsed here again, since it
// began in a page running agent-written code.

export interface PreviewTarget {
  readonly projectId: ProjectId;
  readonly appUrl: string;
  readonly route: string;
  /** The page its notes go to; null for an app opened with no task, whose first note names a page. */
  readonly taskId: TaskId | null;
  readonly pageLabel: string;
  readonly repoPath: string;
  /** The pass copy the page runs in, whose own sign-in and cookie store the window uses; null for the project's app. */
  readonly copyId: CopyId | null;
}

/** Whether this window can open a Preview: only the desktop app has one, and only on This Mac, where the app runs. */
export const previewAvailable = (): boolean => isTauri() && !hostIsRemote();

// The task each project's Preview window was last opened for, as this window knows it. A Preview outlives a
// webview reload, so this lives in the window's session storage.
const SHOWN_FOR_KEY = 'tendb.preview.shownFor';
const ShownFor = z.record(z.string(), TaskId.nullable());

const readShownFor = (): z.infer<typeof ShownFor> =>
  readStored(() => sessionStorage, SHOWN_FOR_KEY, ShownFor, {});

const writeShownFor = (shown: z.infer<typeof ShownFor>): void => {
  sessionStorage.setItem(SHOWN_FOR_KEY, JSON.stringify(shown));
};

/** The task the project's Preview was last opened for (null: none); undefined when this window opened none. */
export const previewShownFor = (projectId: ProjectId): TaskId | null | undefined =>
  readShownFor()[projectId];

/** Opens, or reuses, the project's Preview on the page's route; its picks go to that page's draft. */
export async function openPreview(target: PreviewTarget): Promise<void> {
  // Bundled on first use, so a window that never opens a preview never builds it.
  const { default: picker } = await import('virtual:picker-source');
  await invoke('open_preview', { ...target, picker });
  writeShownFor({ ...readShownFor(), [target.projectId]: target.taskId });
}

/** Drops picks from the project's Preview, saying `notice` there when there is one. */
export async function dropPreviewPicks(
  projectId: ProjectId,
  pickIds: readonly string[],
  notice: string | null = null,
): Promise<void> {
  if (!isTauri() || pickIds.length === 0) return;
  await invoke('drop_preview_picks', { projectId, pickIds, notice });
}

export async function flashPreviewPick(projectId: ProjectId, pickId: string): Promise<void> {
  if (!isTauri()) return;
  await invoke('flash_preview_pick', { projectId, pickId });
}

/** Closes the project's Preview, once the pass it showed has ended. */
export async function closePreview(projectId: ProjectId): Promise<void> {
  if (!isTauri()) return;
  await invoke('close_preview', { projectId });
  const { [projectId]: _closed, ...rest } = readShownFor();
  writeShownFor(rest);
}

/** The copies whose apps the open Preview windows show. */
export async function previewCopies(): Promise<readonly CopyId[]> {
  if (!isTauri()) return [];
  return z.array(CopyId).parse(await invoke('preview_copies'));
}

/** Answers `preview-heard` with the words tidied up; null when nothing came of it, and what was heard stands. */
export async function tidiedPreviewWords(
  { projectId, take }: PreviewHeard,
  words: string | null,
): Promise<void> {
  await invoke('tidied_preview_words', { projectId, take, words });
}

export interface PreviewHandlers {
  readonly picked: (arrived: PickArrived) => void;
  readonly removed: (removed: PickRemoved) => void;
  readonly showComposer: (shown: PreviewShowComposer) => void;
  readonly heard: (heard: PreviewHeard) => void;
}

/** Listens for what the shell emits from Previews; a payload that doesn't parse is dropped. */
export async function listenToPreviews(handlers: PreviewHandlers): Promise<UnlistenFn> {
  const off = await Promise.all([
    listen<unknown>('preview-pick', (event) => {
      const parsed = PickArrived.safeParse(event.payload);
      if (parsed.success) handlers.picked(parsed.data);
    }),
    listen<unknown>('preview-pick-removed', (event) => {
      const parsed = PickRemoved.safeParse(event.payload);
      if (parsed.success) handlers.removed(parsed.data);
    }),
    listen<unknown>('preview-show-composer', (event) => {
      const parsed = PreviewShowComposer.safeParse(event.payload);
      if (parsed.success) handlers.showComposer(parsed.data);
    }),
    listen<unknown>('preview-heard', (event) => {
      const parsed = PreviewHeard.safeParse(event.payload);
      if (parsed.success) handlers.heard(parsed.data);
    }),
  ]);
  return () => {
    for (const unlisten of off) unlisten();
  };
}
