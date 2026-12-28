import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { AGENT_SKILL_TOKEN_FILE } from '@10db/contracts';
import { z } from 'zod';

const RuntimeInfo = z.object({
  pid: z.int(),
  port: z.int(),
  protocolVersion: z.int(),
  startedAt: z.iso.datetime(),
  /** The skill's file mailbox (`SkillMailboxFile`), by real path; null when it could not be made. */
  mailbox: z.string().nullable().default(null),
});
export type RuntimeInfo = z.infer<typeof RuntimeInfo>;

/** Write-then-rename, so a reader (the crash test, the desktop shell) never sees a half-written file. */
function writeAtomically(path: string, content: string, mode: number): void {
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  // `wx` never follows a link or reuses a file someone else left at the name.
  const fd = openSync(tmp, 'wx', mode);
  try {
    try {
      writeFileSync(fd, content);
    } finally {
      closeSync(fd);
    }
    chmodSync(tmp, mode);
    renameSync(tmp, path);
  } catch (error) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // The first error is the one to report.
    }
    throw error;
  }
}

/**
 * `daemon.json` tells the UI and the agent tools where to connect; `agent-skill-token` (0600) holds the agents'
 * bearer token. `ui-token` (0600) holds the window's only when the daemon made that token itself (a run from
 * source, a fixed development token). When the app handed the window's token over (`readWindowToken`), no file holds
 * it, and `uiToken` here is the agents' token, for an agent tool from before an update that still reads this file.
 *
 * A crashed daemon leaves its `daemon.json` behind, so that goes before the new tokens are written:
 * a reader that sees a new token then finds no `daemon.json`, or the new one, and never pairs
 * the new token with the old port.
 */
export function writeRuntimeFiles(
  dataDir: string,
  info: RuntimeInfo,
  uiToken: string,
  agentSkillToken: string,
): void {
  rmSync(join(dataDir, 'daemon.json'), { force: true });
  writeAtomically(join(dataDir, 'ui-token'), uiToken, 0o600);
  writeAtomically(join(dataDir, AGENT_SKILL_TOKEN_FILE), agentSkillToken, 0o600);
  writeAtomically(join(dataDir, 'daemon.json'), `${JSON.stringify(info, null, 2)}\n`, 0o644);
}

export function readRuntimeInfo(dataDir: string): RuntimeInfo {
  return RuntimeInfo.parse(JSON.parse(readFileSync(join(dataDir, 'daemon.json'), 'utf8')));
}

export function removeRuntimeFiles(dataDir: string): void {
  rmSync(join(dataDir, 'daemon.json'), { force: true });
}
