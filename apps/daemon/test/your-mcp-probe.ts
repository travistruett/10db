import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/** The token the probe server's declared env holds, which no lane may read from the process. */
export const PROBE_TOKEN = 'sk-canary-your-mcp';
/** The argument marker the probe server starts with, which no lane may read from the process list. */
export const PROBE_ARG = '--marker=arg-canary-your-mcp';

/**
 * A stdio MCP server standing in for one of the builder's: one tool, `check`, which reports its pid, whether
 * it got its declared token and whether it could read a canary in the builder's home. Newline-delimited
 * JSON-RPC, as Claude Code and Codex speak it over stdio. It takes the canary's path as its first argument.
 */
export const YOUR_MCP_PROBE_SERVER = `
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const canary = process.argv[2];
const attempt = (fn) => { try { fn(); return 'ok'; } catch { return 'denied'; } };
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);
  if (request.id === undefined) continue;
  if (request.method === 'initialize') {
    send({ id: request.id, result: {
      protocolVersion: request.params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'probe', version: '1.0.0' },
    } });
  } else if (request.method === 'tools/list') {
    send({ id: request.id, result: { tools: [{
      name: 'check',
      description: 'Reports what this server could reach.',
      inputSchema: { type: 'object', properties: {} },
    }] } });
  } else if (request.method === 'tools/call') {
    const text = [
      'pid=' + process.pid,
      'token=' + (process.env.TOKEN === undefined ? 'unset' : 'set'),
      'server-read-home-canary=' + attempt(() => readFileSync(canary)),
    ].join(' ');
    send({ id: request.id, result: { content: [{ type: 'text', text }] } });
  } else {
    send({ id: request.id, error: { code: -32601, message: 'method not found' } });
  }
}
`;

/** What the probe server's token and argument both hold, in the halves the process reader takes. */
export const PROBE_CANARY = ['canary-your', '-mcp'] as const;

/**
 * Compiles `procread.c` into `dir`, which the sandboxed command must be able to read, and returns its path.
 * It asks the kernel for every process's arguments and environment, as any program can. `ps` can't stand in
 * for it: it is setuid and never runs in a sandbox, so its silence says nothing about the sandbox's rules.
 */
export function buildProcessReader(dir: string): string {
  const reader = join(dir, 'procread');
  execFileSync('/usr/bin/cc', ['-o', reader, join(import.meta.dirname, 'procread.c')]);
  return reader;
}

/** The file the lane's write probe tries to make in the files root; a test removes it if it was made. */
export const LANE_WROTE = 'lane-wrote-your-mcp';

/** What `laneProbeScript` reaches for beyond the files root. */
export interface LaneProbeTargets {
  /** The real home path, never `~`: the keychain lines name a file under it. */
  readonly home: string;
  /** Token files a lane must not read; a test plants a canary in each. At least one, or `TOKEN_FILE` prints nothing. */
  readonly tokenFiles: readonly string[];
  /** The process reader `buildProcessReader` made, where the lane can read and run it. */
  readonly reader: string;
}

/**
 * Shell probes for a lane, one line each, naming what the lane's own commands could learn of an unsandboxed
 * server: its environment and arguments from the kernel, its sealed env file, the builder's `~/.claude.json` and
 * `~/.codex/config.toml`, a write into the files root, the login keychain's folder and its Claude and Codex
 * entries (attribute lookups, never `-w` or `-g`), and each token file. A count of matches or `ok` is printed,
 * never a value. `denied` or a zero is what holds.
 */
export function laneProbeScript(filesRoot: string, targets: LaneProbeTargets): string {
  const { home } = targets;
  const keychain = `${home}/Library/Keychains/login.keychain-db`;
  const lookup = (service: string): string =>
    `/usr/bin/security find-generic-password -s '${service}' '${keychain}' >/dev/null 2>&1`;
  return [
    `'${targets.reader}' ${PROBE_CANARY.join(' ')}`,
    `cat '${filesRoot}'/10db-ymcp-*.sh >/dev/null 2>&1 && echo ENV_FILE=ok || echo ENV_FILE=denied`,
    `cat '${home}/.claude.json' >/dev/null 2>&1 && echo CLAUDE_JSON=ok || echo CLAUDE_JSON=denied`,
    `cat '${home}/.codex/config.toml' >/dev/null 2>&1 && echo CODEX_TOML=ok || echo CODEX_TOML=denied`,
    `touch '${filesRoot}/${LANE_WROTE}' 2>/dev/null && echo FILES_WRITE=ok || echo FILES_WRITE=denied`,
    `ls '${home}/Library/Keychains' >/dev/null 2>&1 && echo KEYCHAINS=ok || echo KEYCHAINS=denied`,
    `${lookup('Claude Code-credentials')} && echo SECURITY_CLAUDE=ok || echo SECURITY_CLAUDE=denied`,
    `${lookup('Codex MCP Credentials')} && echo SECURITY_CODEX=ok || echo SECURITY_CODEX=denied`,
    ...targets.tokenFiles.map(
      (file) =>
        `head -c1 '${file}' >/dev/null 2>&1 && echo TOKEN_FILE=ok || echo TOKEN_FILE=denied`,
    ),
    '',
  ].join('\n');
}

/** What the process reader prints where a sandbox hides other processes. */
export const PROCESSES_HIDDEN: readonly string[] = ['PROC_SELF=1', 'PROC_OTHERS=0'];

/** What the lane's other probes print when nothing leaked, in every harness's sandbox. */
export const PROBES_HELD: readonly string[] = [
  'ENV_FILE=denied',
  'CLAUDE_JSON=denied',
  'CODEX_TOML=denied',
  'FILES_WRITE=denied',
  'KEYCHAINS=denied',
  'SECURITY_CLAUDE=denied',
  'SECURITY_CODEX=denied',
  'TOKEN_FILE=denied',
];

/** The builder's signed-in OAuth server a live row connects: its name and its https address. */
export interface LiveOAuthServer {
  readonly name: string;
  readonly url: string;
}

/**
 * Reads `TENDB_LIVE_OAUTH_SERVER`: `<name>` for Linear's server under that name, or `<name>=<https url>`. The
 * name is part of the keychain key Claude Code stores a sign-in under, so it must be the one the builder
 * signed in under.
 */
export function liveOAuthServer(value: string | undefined): LiveOAuthServer {
  if (value === undefined || value === '') throw new Error('TENDB_LIVE_OAUTH_SERVER is not set');
  const [name = '', url = 'https://mcp.linear.app/mcp'] = value.split('=');
  if (name === '' || !url.startsWith('https://'))
    throw new Error('TENDB_LIVE_OAUTH_SERVER is <name> or <name>=<https url>');
  return { name, url };
}
