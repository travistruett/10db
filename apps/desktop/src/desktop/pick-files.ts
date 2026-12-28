import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';

/** One thing the builder picked in the Mac's open panel. */
const PickedItem = z.object({
  path: z.string(),
  name: z.string(),
  folder: z.boolean(),
  size: z.number(),
});
export type PickedItem = z.infer<typeof PickedItem>;

/** Opens one Mac panel that takes files and folders alike; empty when the builder cancels. */
export async function pickFilesOrFolders(): Promise<readonly PickedItem[]> {
  return z.array(PickedItem).parse(await invoke('pick_files_or_folders'));
}

/** Reads a file picked in the last panel. The shell reads each once, and nothing that was not picked. */
export async function readPickedFile(picked: PickedItem): Promise<File> {
  const bytes = z
    .instanceof(ArrayBuffer)
    .parse(await invoke('read_picked_file', { path: picked.path }));
  return new File([bytes], picked.name);
}
