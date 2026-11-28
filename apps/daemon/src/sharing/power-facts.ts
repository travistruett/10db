import { execFile } from 'node:child_process';
import type { PowerFactsDto } from '@10db/contracts';
import type { Clock } from '../clock';

const RUN_TIMEOUT_MS = 5_000;
const CACHE_MS = 60_000;

/**
 * FileVault from `fdesetup status`: its first line is "FileVault is On." or "FileVault is Off.". A Mac with
 * deferred enablement reads as on: FileVault turns on at the next sign-in, and from then a restart waits at the
 * login screen. Anything else is null, never a guess.
 */
export function parseFileVault(stdout: string): boolean | null {
  if (/^Deferred enablement appears to be active/m.test(stdout)) return true;
  const match = /^FileVault is (On|Off)\b/m.exec(stdout);
  if (match === null) return null;
  return match[1] === 'On';
}

/**
 * Restart after a power failure from `pmset -g`: its `autorestart` line, 1 or 0. A Mac without the setting (a
 * laptop) prints no such line, which is null.
 */
export function parseAutoRestart(stdout: string): boolean | null {
  const match = /^\s*autorestart\s+(\S+)\s*$/m.exec(stdout);
  if (match === null) return null;
  if (match[1] === '1') return true;
  if (match[1] === '0') return false;
  return null;
}

/** Runs a macOS tool with no shell; stdout, or null when it can't run, exits non-zero or times out. */
function runTool(file: string, args: readonly string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: RUN_TIMEOUT_MS, env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } },
      (error, stdout) => {
        resolve(error === null ? stdout : null);
      },
    );
  });
}

async function readNow(): Promise<PowerFactsDto> {
  if (process.platform !== 'darwin') return { fileVault: null, restartsAfterPowerFailure: null };
  const [fileVault, pmset] = await Promise.all([
    runTool('/usr/bin/fdesetup', ['status']),
    runTool('/usr/bin/pmset', ['-g']),
  ]);
  return {
    fileVault: fileVault === null ? null : parseFileVault(fileVault),
    restartsAfterPowerFailure: pmset === null ? null : parseAutoRestart(pmset),
  };
}

export interface PowerFacts {
  /** Read on request and kept for a minute; never rejects. */
  read(): Promise<PowerFactsDto>;
}

export function createPowerFacts(deps: { readonly clock: Clock }): PowerFacts {
  let cached: { readonly at: number; readonly facts: Promise<PowerFactsDto> } | null = null;
  return {
    read() {
      const now = deps.clock.now().getTime();
      if (cached === null || now - cached.at >= CACHE_MS) cached = { at: now, facts: readNow() };
      return cached.facts;
    },
  };
}
