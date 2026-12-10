import { appendFile } from 'node:fs/promises';
import type { FolderOpener } from './open-in-editor';

/**
 * A folder opener that opens nothing and writes one line, `<app>\t<folder>` (and `\t<file>:<line>` when a file was
 * asked for), per open to `file`: what the fake-adapter daemon (the e2e's) uses, so a test never launches an app on the
 * machine it runs on.
 */
export function recordingFolderOpener(file: string): FolderOpener {
  return async (app, folder, _signal, opened) => {
    const at =
      opened === undefined
        ? ''
        : `\t${opened.path}${opened.line === undefined ? '' : `:${String(opened.line)}`}`;
    await appendFile(file, `${app}\t${folder}${at}\n`);
  };
}
