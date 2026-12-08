import { open } from 'node:fs/promises';
import { loginOutputTail } from '../pictures';

/** The terminal's escape codes: an OSC string, a CSI sequence, then any other two-byte escape. */
const TERMINAL_CODE =
  // oxlint-disable-next-line no-control-regex -- the escape character is what this matches.
  /\u001b\][^\u0007\u001b\n]*(?:\u0007|\u001b\\)?|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[ -/]*[0-~]/g;

/** How many of a log's last lines are shown. */
const SHOWN_LINES = 40;

/** How much of the end of a log is read; a longer log is cut at a line start inside it. */
const READ_BYTES = 32 * 1024;

/** The last lines of a command's output, terminal codes removed and every address, token and secret masked. */
export function maskedTail(output: string): string {
  return loginOutputTail(output.replace(TERMINAL_CODE, ''), SHOWN_LINES);
}

/**
 * The last lines of a command's log, masked as `maskedTail` does; empty when the log is gone or empty. Reads
 * only the end, so a log that has grown large costs the same.
 */
export async function maskedLogTail(path: string): Promise<string> {
  let handle;
  try {
    handle = await open(path, 'r');
  } catch {
    return '';
  }
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - READ_BYTES);
    const buffer = Buffer.alloc(size - start);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    let text = buffer.subarray(0, bytesRead).toString('utf8');
    // A read that began mid-line drops that partial first line.
    if (start > 0) text = text.slice(text.indexOf('\n') + 1);
    return maskedTail(text);
  } catch {
    return '';
  } finally {
    await handle.close().catch(() => undefined);
  }
}
