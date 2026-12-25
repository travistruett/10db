import { execFile } from 'node:child_process';

/** Opens a path or a page on the Mac with `/usr/bin/open`; rejects when it can't. */
export function openWithSystem(target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/open', [target], (error) => {
      if (error === null) resolve();
      else reject(error instanceof Error ? error : new Error('open failed'));
    });
  });
}
