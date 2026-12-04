import { AgentCopyState, type AgentCopy, type ToolCheck } from '@10db/contracts';
import type { SetupRow } from './claude-row';

const INSTALL_PREFIXES = '/opt/homebrew/bin, /usr/local/bin and /usr/bin';

/** git is required: the factory cannot work without it. */
export function gitRow(git: ToolCheck | undefined): SetupRow {
  if (git === undefined) return { mark: 'pending', detail: 'Looking for git…' };
  if (git.path === null) return { mark: 'bad', detail: `Not found in ${INSTALL_PREFIXES}.` };
  return { mark: 'ok', detail: git.version ?? git.path };
}

/**
 * Codex is an alternative to Claude Code: one of the two must be found. Without it the row is optional
 * while Claude Code is there, and a problem when neither is.
 */
export function codexRow(
  codex: ToolCheck | undefined,
  copy: AgentCopy | undefined,
  claudeFound: boolean,
): SetupRow {
  if (codex === undefined) return { mark: 'pending', detail: 'Looking for Codex…' };
  if (codex.path !== null) return { mark: 'ok', detail: codex.version ?? codex.path };
  if (copy?.state === AgentCopyState.Fetching)
    return {
      mark: 'pending',
      detail: `Downloading Codex ${copy.running}, the release 10db runs, and checking it against its recorded checksum…`,
    };
  if (copy?.state === AgentCopyState.Refused)
    return {
      mark: claudeFound ? 'warn' : 'bad',
      detail: `${copy.problem ?? `Codex ${copy.running} was refused.`} Recheck removes this copy and downloads a fresh one, checked against the same recorded checksum.`,
    };
  return claudeFound
    ? { mark: 'warn', detail: 'Optional. Needed only for projects on a ChatGPT plan.' }
    : { mark: 'bad', detail: 'Not found. Set up Codex or Claude Code to continue.' };
}

/** gh is optional: without it only "Commit directly" is possible. */
export function ghRow(gh: ToolCheck | undefined): SetupRow {
  if (gh === undefined) return { mark: 'pending', detail: 'Looking for the GitHub CLI…' };
  if (gh.path === null)
    return { mark: 'warn', detail: 'Not found. Needed only for pull requests.' };
  if (gh.signedIn === null) {
    return { mark: 'warn', detail: 'Not signed in.' };
  }
  return { mark: 'ok', detail: `${gh.version ?? gh.path}, signed in as ${gh.signedIn}` };
}
