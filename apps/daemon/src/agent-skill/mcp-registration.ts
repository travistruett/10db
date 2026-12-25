import { type ChildProcess, execFile, type ExecException } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  AgentServerState,
  AgentSkillTool,
  BUILDER_MCP_SERVER,
  type AgentServer,
  Provider,
} from '@10db/contracts';
import { parse as parseToml } from 'smol-toml';
import { z } from 'zod';
import { AUTOUPDATE_OFF, HARNESS_TRAITS, type Launcher } from '../environment';
import { firstExecutable } from '../git';
import type { Logger } from '../log';
import { isEqualOrUnder, realOrSelf } from '../sandbox';

const CLI_TIMEOUT_MS = 20_000;
/** How long a CLI that was told to end gets to do so, and how long a stopping daemon waits for one that writes. */
const CLI_GRACE_MS = 5_000;

/** What 10db's entry runs: the app's own node on the MCP bridge that ships beside the daemon. */
export interface BridgeCommand {
  readonly node: string;
  readonly script: string;
}

export interface McpRegistration {
  /** Adds or removes 10db's entry in each tool in the background; a later call wins over one under way. */
  apply(enabled: boolean): void;
  servers(): AgentServer[];
  /** Starts nothing more, and waits a short while for a change under way. */
  stop(): Promise<void>;
}

const APP_NODE = '/10db.app/Contents/MacOS/tendb-node';
const APP_SCRIPT = '/daemon/builder-mcp.mjs';
/** Where macOS runs a downloaded app that was never moved: a path of this launch alone. */
const TRANSLOCATED = '/AppTranslocation/';

/**
 * An entry just as a tool's own `mcp add` writes 10db's: Codex the first two keys, Claude Code all four. `tools` is
 * where Codex keeps each tool the builder told it to always allow, which changes nothing of what 10db added. Anything
 * more in it is a change the builder made.
 */
const AsAdded = z.strictObject({
  command: z.string(),
  args: z.tuple([z.string()]),
  type: z.literal('stdio').optional(),
  env: z.strictObject({}).optional(),
  tools: z.record(z.string(), z.strictObject({ approval_mode: z.literal('approve') })).optional(),
});
type AsAdded = z.infer<typeof AsAdded>;

/** Whether an entry runs 10db's own bridge, wherever its app was; the builder may have added it by hand. */
const isOwn = ({ command, args: [script] }: Pick<AsAdded, 'command' | 'args'>): boolean =>
  command.endsWith(APP_NODE) && script.endsWith(APP_SCRIPT);

/**
 * The bridge of the app this daemon runs from. Null from anywhere else, whose entry 10db couldn't tell as its own,
 * and from a translocated app, whose path is gone at the next launch.
 */
export function appBridge(node: string, daemonDir: string): BridgeCommand | null {
  const script = join(daemonDir, 'builder-mcp.mjs');
  if (node.includes(TRANSLOCATED)) return null;
  return isOwn({ command: node, args: [script] }) ? { node, script } : null;
}

/** What a tool has under 10db's name: nothing, 10db's entry as it was added, or one that is the builder's. */
type Found = AsAdded | 'builders' | null;

function foundOf(entry: unknown): Found {
  if (entry === undefined) return null;
  const parsed = AsAdded.safeParse(entry);
  return parsed.success && isOwn(parsed.data) ? parsed.data : 'builders';
}

const Servers = z.record(z.string(), z.unknown()).optional();
const ClaudeSettings = z.object({ mcpServers: Servers }).transform((file) => file.mcpServers);
const CodexSettings = z.object({ mcp_servers: Servers }).transform((file) => file.mcp_servers);

/** A tool's own command, and the environment it runs in. */
interface Cli {
  readonly path: string;
  readonly env: Record<string, string>;
}

/** Why a tool's entry could not be read or changed, in words Settings shows. */
class RegistrationError extends Error {
  override readonly name = 'RegistrationError';
}

/** Why a command failed: the tool's own first line, never more, since a parser's message can quote the file. */
function problemOf(error: ExecException, stdout: string, stderr: string): string {
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'It printed more than 10db reads';
  const lines = `${stderr}\n${stdout}`
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const said = lines.find((line) => line.startsWith('Error:')) ?? lines[0];
  return (said ?? error.message).replace(/^Error: /, '').slice(0, 300);
}

/**
 * Keeps 10db's MCP server in the builder's Claude Code and Codex settings while the switch is on, through each
 * tool's own `mcp add` and `mcp remove`. It touches only an entry that is just as 10db added it.
 */
export function createMcpRegistration(deps: {
  readonly bridge: BridgeCommand;
  readonly home: string;
  /** Folders whose programs aren't the builder's own: 10db's, and every one a lane writes. Read at each change. */
  readonly closedRoots: () => readonly string[];
  /** The builder's login environment and the settings folders it names, which their terminal uses. */
  readonly launcher: Pick<Launcher, 'projectEnv' | 'loginConfigDir' | 'loginCodexHome'>;
  readonly logger: Logger;
}): McpRegistration {
  const { bridge, home, launcher } = deps;
  const tools = Object.values(AgentSkillTool);
  const states = new Map<AgentSkillTool, AgentServer>();
  let latest = 0;
  let work = Promise.resolve();
  let stopped = false;
  /** The CLI that is changing a tool's settings, and the whole change it is part of. */
  let child: ChildProcess | null = null;
  let changing = Promise.resolve();

  const claudeFolder = launcher.loginConfigDir();
  const codexFolder = launcher.loginCodexHome();
  const claudeSettings = join(claudeFolder ?? home, '.claude.json');
  const codexHome = codexFolder ?? join(home, '.codex');
  const codexSettings = join(codexHome, 'config.toml');
  const env = Object.fromEntries(
    Object.entries<string | null>({
      ...launcher.projectEnv(),
      ...AUTOUPDATE_OFF,
      HOME: home,
      // Null where the terminal's folder is the tool's default, or a relative path that names no one place.
      [HARNESS_TRAITS[Provider.Claude].home.envVar]: claudeFolder,
      [HARNESS_TRAITS[Provider.Codex].home.envVar]: codexFolder,
    }).filter((entry): entry is [string, string] => entry[1] !== null),
  );

  /** Whether the tool has ever run here: 10db makes no settings for one that is only installed. */
  const isUsed = (tool: AgentSkillTool): boolean => {
    switch (tool) {
      case AgentSkillTool.ClaudeCode:
        return existsSync(claudeSettings);
      case AgentSkillTool.Codex:
        return existsSync(codexHome);
    }
  };

  /**
   * The command the builder's terminal runs, never the copy sessions run: another version migrates more of a settings
   * file than the entry. It runs outside any sandbox, so neither it nor what it starts comes from a closed folder,
   * named on the PATH or reached through a link. Null when there is none.
   */
  const cliOf = (tool: AgentSkillTool): Cli | null => {
    const closed = deps.closedRoots().flatMap((root) => [root, realOrSelf(root)]);
    const isOpen = (path: string): boolean =>
      ![path, realOrSelf(path)].some((at) => closed.some((root) => isEqualOrUnder(at, root)));
    const dirs = (env['PATH'] ?? '')
      .split(delimiter)
      .filter((dir) => isAbsolute(dir) && isOpen(dir));
    const path = firstExecutable(dirs.map((dir) => join(dir, commandOf(tool))).filter(isOpen));
    return path === null ? null : { path, env: { ...env, PATH: dirs.join(delimiter) } };
  };

  /** One `mcp` command. One that hangs is told to end and then given up on, never killed: it may be writing. */
  const run = (cli: Cli, args: readonly string[]): Promise<void> =>
    new Promise((resolve, reject) => {
      const tooSlow = `It did not answer within ${String(CLI_TIMEOUT_MS / 1000)} seconds`;
      let late = false;
      const started = execFile(
        cli.path,
        ['mcp', ...args],
        { env: cli.env, cwd: home, maxBuffer: 1_000_000 },
        (error, stdout, stderr) => {
          clearTimeout(hung);
          clearTimeout(deaf);
          if (child === started) child = null;
          if (error === null) resolve();
          else reject(new RegistrationError(late ? tooSlow : problemOf(error, stdout, stderr)));
        },
      );
      child = started;
      const hung = setTimeout(() => {
        late = true;
        started.kill('SIGTERM');
      }, CLI_TIMEOUT_MS);
      const deaf = setTimeout(() => {
        reject(new RegistrationError(tooSlow));
      }, CLI_TIMEOUT_MS + CLI_GRACE_MS);
    });

  /**
   * Both files are read and never written. No command shows a whole entry: `claude mcp get` starts the server to
   * check on it, and `codex mcp get` leaves out what the builder approved in it.
   */
  const entryIn = async (
    path: string,
    writer: string,
    serversOf: (text: string) => Readonly<Record<string, unknown>> | undefined,
  ): Promise<Found> => {
    const text = await readFile(path, 'utf8');
    let servers: ReturnType<typeof serversOf>;
    try {
      servers = serversOf(text);
    } catch {
      throw new RegistrationError(`${path} can't be read as ${writer} writes it`);
    }
    return foundOf(servers?.[BUILDER_MCP_SERVER]);
  };
  const find = async (tool: AgentSkillTool): Promise<Found> => {
    switch (tool) {
      case AgentSkillTool.ClaudeCode:
        return entryIn(claudeSettings, 'Claude Code', (text) =>
          ClaudeSettings.parse(JSON.parse(text)),
        );
      case AgentSkillTool.Codex:
        return existsSync(codexSettings)
          ? entryIn(codexSettings, 'Codex', (text) => CodexSettings.parse(parseToml(text)))
          : null;
    }
  };

  const commandOf = (tool: AgentSkillTool): string => {
    switch (tool) {
      case AgentSkillTool.ClaudeCode:
        return 'claude';
      case AgentSkillTool.Codex:
        return 'codex';
    }
  };
  const scopeOf = (tool: AgentSkillTool): readonly string[] => {
    switch (tool) {
      case AgentSkillTool.ClaudeCode:
        return ['--scope', 'user'];
      case AgentSkillTool.Codex:
        return [];
    }
  };

  const settle = async (tool: AgentSkillTool, enabled: boolean): Promise<AgentServerState> => {
    const cli = isUsed(tool) ? cliOf(tool) : null;
    if (cli === null) return AgentServerState.NotInstalled;
    const found = await find(tool);
    if (found === 'builders') return AgentServerState.LeftAsIs;
    const { node, script } = bridge;
    if (enabled && found?.command === node && found.args[0] === script)
      return AgentServerState.Added;
    const calls = [
      ...(found === null ? [] : [['remove', ...scopeOf(tool), BUILDER_MCP_SERVER]]),
      ...(enabled ? [['add', ...scopeOf(tool), BUILDER_MCP_SERVER, '--', node, script]] : []),
    ];
    if (stopped) throw new RegistrationError('10db is closing');
    const change = (async () => {
      for (const args of calls) await run(cli, args);
    })();
    changing = change.catch(() => undefined);
    await change;
    return enabled ? AgentServerState.Added : AgentServerState.NotAdded;
  };

  const applyTo = async (tool: AgentSkillTool, enabled: boolean): Promise<AgentServer> => {
    try {
      return { tool, state: await settle(tool, enabled), reason: null };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (!stopped) deps.logger.warn({ tool, error: reason }, "could not settle 10db's MCP server");
      return { tool, state: AgentServerState.Failed, reason };
    }
  };

  const check = (tool: AgentSkillTool): void => {
    states.set(tool, { tool, state: AgentServerState.Checking, reason: null });
  };
  for (const tool of tools) check(tool);

  return {
    apply(enabled) {
      latest += 1;
      const turn = latest;
      for (const tool of tools) check(tool);
      const isCurrent = (): boolean => turn === latest && !stopped;
      work = work.then(async () => {
        for (const tool of tools) {
          if (!isCurrent()) return;
          const settled = await applyTo(tool, enabled);
          if (isCurrent()) states.set(tool, settled);
        }
      });
    },
    servers: () => [...states.values()],
    async stop() {
      stopped = true;
      const settled = new AbortController();
      const waited = delay(CLI_GRACE_MS, undefined, { signal: settled.signal });
      await Promise.race([changing, waited]);
      settled.abort();
      await waited.catch(() => undefined);
      child?.kill('SIGTERM');
    },
  };
}
