import { appendFile } from 'node:fs/promises';

/**
 * A page opener that opens nothing and writes one line per address to `file`: what the fake-adapter daemon
 * (the e2e's) uses, so a test never opens a browser on the machine it runs on.
 */
export function recordingUrlOpener(file: string): (url: string) => Promise<void> {
  return async (url) => {
    await appendFile(file, `${url}\n`);
  };
}
