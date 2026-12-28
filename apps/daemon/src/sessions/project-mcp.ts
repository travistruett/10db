import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  McpTransport,
  McpVerdict,
  type McpConfigEntry,
  type McpServerReview,
} from '@10db/contracts';
import { z } from 'zod';
import { AwsCredentialsError, type AwsCredentialsExporter } from '../environment';
import { describeIssues, shownText } from './config-issues';
import { MCP_HOSTS_FILE, McpHostsFileError, readMcpHosts } from './mcp-hosts-file';
import { McpServerName } from './mcp-server-name';
import {
  readRegisteredConfigFileIn,
  readRepoConfigFileIn,
  RepoConfigFileError,
  type RepoConfigReader,
} from './repo-config-file';

/** 10db's own MCP server in every managed session. A repo server with this name never replaces it. */
export const TENDB_MCP_SERVER = '10db';
/**
 * The session variables a stdio server gets without naming them in its config, so its command is
 * looked up and run as in the builder's shell. Its sandbox adds the lane allowlist, its own temp dir
 * and its package caches.
 */
export const STDIO_BASE_ENV = ['PATH', 'HOME'] as const;
const PROJECT_MCP_FILE = '.mcp.json';
/** `${NAME}` or `${NAME:-default}`, as Claude Code writes them in `.mcp.json`. */
const VARIABLE_REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** An environment variable's name, as a shell writes it. */
export const EnvName = z.string().regex(ENV_NAME, 'must be a variable name');
/** Names that look like credentials: 10db's billing, Claude Code's and AWS's, and anything named like a secret. */
export const SENSITIVE_NAME =
  /^(?:ANTHROPIC_|CLAUDE_|AWS_)|TOKEN|SECRET|PASS|AUTH|DSN|API_?KEY|CREDENTIAL|_KEY$|_PAT$/i;

/** An HTTP header name is an RFC 9110 token. */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** http or https only; a `${VAR}` may stand in the URL, which the URL parser accepts. */
export const RemoteUrl = z.string().refine(
  (value) => {
    try {
      const protocol = new URL(value).protocol;
      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  },
  { error: 'must be an http or https URL' },
);
export const HeaderMap = z.record(
  z.string().regex(HEADER_NAME, 'must be an HTTP header name'),
  z.string(),
);
const StdioServer = z.strictObject({
  type: z.literal('stdio').optional(),
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  env: z.record(EnvName, z.string()).optional(),
});
const RemoteServer = z.strictObject({
  type: z.enum(['http', 'sse']),
  url: RemoteUrl,
  headers: HeaderMap.optional(),
});
const McpFile = z.strictObject({
  mcpServers: z.record(McpServerName, z.union([StdioServer, RemoteServer])),
});
type DeclaredServer = z.infer<typeof StdioServer> | z.infer<typeof RemoteServer>;

/** A repo-declared MCP server, approved and with every `${VAR}` expanded. Provider-neutral. */
export type ProjectMcpServer =
  | {
      readonly type: 'stdio';
      readonly command: string;
      readonly args: readonly string[];
      /** PATH, HOME and the approved variables; the lane sandbox adds its allowlist and nothing else. */
      readonly env: Readonly<Record<string, string>>;
      /** The hosts its approval names: its sandbox reaches these and no others. */
      readonly hosts: readonly string[];
    }
  | RemoteMcpServer;

/** A repo-declared http or sse server: Claude Code connects to it, so no process needs a sandbox. */
export interface RemoteMcpServer {
  readonly type: 'http' | 'sse';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>> | null;
}

/** The approved servers by how they reach a session: a stdio one only through the lane sandbox. */
export function splitProjectMcp(servers: Readonly<Record<string, ProjectMcpServer>>): {
  readonly stdio: Readonly<Record<string, Extract<ProjectMcpServer, { type: 'stdio' }>>>;
  readonly remote: Readonly<Record<string, RemoteMcpServer>>;
} {
  const stdio: Record<string, Extract<ProjectMcpServer, { type: 'stdio' }>> = {};
  const remote: Record<string, RemoteMcpServer> = {};
  for (const [name, server] of Object.entries(servers)) {
    if (server.type === 'stdio') stdio[name] = server;
    else remote[name] = server;
  }
  return { stdio, remote };
}

/** One server as the repo declares it, before approval or expansion. */
export interface RepoMcpServer {
  readonly name: string;
  readonly declared: DeclaredServer;
  readonly review: McpServerReview;
}

/** The repo's `.mcp.json`, parsed. */
export interface RepoMcp {
  readonly servers: readonly RepoMcpServer[];
  /** Servers ignored for their name; the runner raises each as an inbox flag. */
  readonly warnings: readonly string[];
}

/** The builder's verdict on one exact config. */
export interface McpApproval {
  readonly verdict: McpVerdict;
  readonly variables: readonly string[];
  readonly hosts: readonly string[];
}

export interface ProjectMcp {
  /** Approved servers, ready to pass to a managed session next to 10db's own. */
  readonly servers: Readonly<Record<string, ProjectMcpServer>>;
  /** The config hash the builder approved for each server in `servers`: what the session runs. */
  readonly configHashes: Readonly<Record<string, string>>;
  readonly warnings: readonly string[];
  /** Servers with no verdict for their current config: each needs an approval card. */
  readonly pending: readonly McpServerReview[];
  readonly denied: readonly string[];
  /** Approved servers 10db can't run as written. Each message names the server and the variable or field. */
  readonly failures: readonly { readonly name: string; readonly message: string }[];
}

/** The repo's `.mcp.json` can't be used as written. The message names the file, and the server and field when there is one. */
export class ProjectMcpError extends Error {
  override readonly name = 'ProjectMcpError';
}

function readMcpFile(repoPath: string, path: string, read: RepoConfigReader): string | null {
  try {
    return read(repoPath, PROJECT_MCP_FILE);
  } catch (error) {
    if (error instanceof RepoConfigFileError)
      throw new ProjectMcpError(`${path} could not be read (${error.message})`);
    throw error;
  }
}

function parseMcpFile(path: string, text: string): z.infer<typeof McpFile> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new ProjectMcpError(
      // The parser quotes the file.
      `${path} is not valid JSON (${shownText(error instanceof Error ? error.message : String(error))}). ` +
        'Fix it, or remove it, so 10db can start sessions in this repo.',
    );
  }
  const parsed = McpFile.safeParse(json);
  if (!parsed.success) {
    throw new ProjectMcpError(`${path} is not a valid MCP config: ${describeIssues(parsed.error)}`);
  }
  return parsed.data;
}

const sortedEntries = (map: Readonly<Record<string, string>> | undefined): [string, string][] =>
  Object.entries(map ?? {}).sort(([a], [b]) => a.localeCompare(b));

/**
 * The profile a stdio server's declared env names as a literal `AWS_PROFILE`: the one whose
 * short-lived credentials 10db exports for it. None for `${...}`, which reads the project env.
 */
function awsProfileOf(server: DeclaredServer): string | null {
  if (!('command' in server)) return null;
  const profile = server.env?.['AWS_PROFILE'];
  return profile === undefined || profile === '' || profile.includes('${') ? null : profile;
}

/**
 * The config as 10db hashes it: defaults filled in and maps sorted, before any expansion. A stdio
 * server's hosts are part of it, so naming another host asks again; a server with none hashes as if
 * the field were absent, so its approval stands. So is the AWS profile 10db exports credentials for:
 * an approval given before that grant existed doesn't cover it, and the server asks again.
 */
function normalized(server: DeclaredServer, hosts: readonly string[]): unknown {
  if (!('command' in server))
    return { transport: server.type, url: server.url, headers: sortedEntries(server.headers) };
  const awsProfile = awsProfileOf(server);
  return {
    transport: McpTransport.Stdio,
    command: server.command,
    args: server.args ?? [],
    env: sortedEntries(server.env),
    ...(hosts.length > 0 ? { hosts } : {}),
    ...(awsProfile === null ? {} : { awsCredentials: awsProfile }),
  };
}

function referencedNames(values: readonly string[]): string[] {
  const names = values.flatMap((value) =>
    [...value.matchAll(VARIABLE_REF)].flatMap((m) => (m[1] === undefined ? [] : [m[1]])),
  );
  return [...new Set(names)].sort();
}

const entriesOf = (map: Readonly<Record<string, string>> | undefined): McpConfigEntry[] =>
  sortedEntries(map).map(([name, value]) => ({ name, value }));

/** What the builder sees on the approval card, and the hash the approval is keyed on. */
function reviewOf(name: string, server: DeclaredServer, hosts: readonly string[]): McpServerReview {
  const stdio = 'command' in server;
  const values = stdio
    ? [server.command, ...(server.args ?? []), ...Object.values(server.env ?? {})]
    : [server.url, ...Object.values(server.headers ?? {})];
  const variables = referencedNames(values);
  return {
    name,
    configHash: createHash('sha256')
      .update(JSON.stringify(normalized(server, hosts)))
      .digest('hex'),
    transport: stdio ? McpTransport.Stdio : server.type,
    command: stdio ? server.command : null,
    args: stdio ? [...(server.args ?? [])] : [],
    url: stdio ? null : server.url,
    env: stdio ? entriesOf(server.env) : [],
    headers: stdio ? [] : entriesOf(server.headers),
    variables,
    sensitive: variables.filter((v) => SENSITIVE_NAME.test(v)),
    hosts: [...hosts],
  };
}

/**
 * A stdio server's command and args are on its sandbox's command line, which every local account can
 * read, so they may hold no `${`: approved values reach it only through its env block.
 */
function expandsOnCommandLine(server: DeclaredServer): boolean {
  return (
    'command' in server && [server.command, ...(server.args ?? [])].some((v) => v.includes('${'))
  );
}

/** 10db's server is `10db` and `mcp__10db__*` is allowed without asking, so no repo name may start with it or contain `__`. */
function reservedName(name: string): boolean {
  return name.startsWith(TENDB_MCP_SERVER) || name.includes('__');
}

function readHosts(
  repoPath: string,
  read: RepoConfigReader,
): ReadonlyMap<string, readonly string[]> {
  try {
    return readMcpHosts(repoPath, read);
  } catch (error) {
    if (error instanceof McpHostsFileError) throw new ProjectMcpError(error.message);
    throw error;
  }
}

/** A warning for each server the hosts file names that 10db doesn't run as a stdio server. */
function strayHosts(
  hosts: ReadonlyMap<string, readonly string[]>,
  servers: readonly RepoMcpServer[],
): string[] {
  return [...hosts.keys()].flatMap((name) => {
    const server = servers.find((s) => s.name === name);
    if (server?.review.transport === McpTransport.Stdio) return [];
    const declared =
      server === undefined
        ? "which the repo's .mcp.json doesn't declare, or declares in a way 10db ignores"
        : `which the repo's .mcp.json declares as an ${server.review.transport} server`;
    return [
      `The repo's ${MCP_HOSTS_FILE} names hosts for "${name}", ${declared}. Only a stdio server's ` +
        'sandbox opens hosts, so these are ignored. Remove the entry, or fix the server name.',
    ];
  });
}

/**
 * The repo's `.mcp.json`, parsed and reviewed with the hosts `.10db/mcp-hosts.json` names, but not yet
 * approved or expanded. A missing file means no servers, or no hosts. An unreadable or invalid file
 * throws, so it is never silently ignored. A project's registered path is read with
 * `readRegisteredConfigFileIn`.
 */
export function readRepoMcp(
  repoPath: string,
  read: RepoConfigReader = readRepoConfigFileIn,
): RepoMcp {
  const path = join(repoPath, PROJECT_MCP_FILE);
  const text = readMcpFile(repoPath, path, read);
  const hosts = readHosts(repoPath, read);
  if (text === null) return { servers: [], warnings: strayHosts(hosts, []) };
  const file = parseMcpFile(path, text);
  const servers: RepoMcpServer[] = [];
  const warnings: string[] = [];
  for (const [name, declared] of Object.entries(file.mcpServers)) {
    if (reservedName(name)) {
      warnings.push(
        `The repo's .mcp.json declares a server named "${name}". 10db's own server is "${TENDB_MCP_SERVER}" and its ` +
          `tools are allowed as mcp__${TENDB_MCP_SERVER}__*, so a repo server whose name starts with "${TENDB_MCP_SERVER}" ` +
          'or contains "__" is ignored in managed sessions. Rename it to use it.',
      );
      continue;
    }
    if (expandsOnCommandLine(declared)) {
      warnings.push(
        `The repo's .mcp.json server "${name}" uses "\${" in its command or args. 10db passes values to a stdio ` +
          'server only through its env block, never on a command line, which other processes on the Mac can read, ' +
          'so it is ignored in managed sessions. Set the value in its env block and have the server read it there.',
      );
      continue;
    }
    const named = 'command' in declared ? (hosts.get(name) ?? []) : [];
    servers.push({ name, declared, review: reviewOf(name, declared, named) });
  }
  return { servers, warnings: [...warnings, ...strayHosts(hosts, servers)] };
}

/**
 * A hash of what the MCP config at a project's registered path says: `.mcp.json` and the hosts file beside it,
 * as they read now. A file that can't be read counts as its reason, so a repaired one changes the hash. The
 * cards about the config name the hash they were raised on, and close when it differs.
 */
export function repoMcpHash(repoPath: string): string {
  const read = (relative: string): string => {
    try {
      return readRegisteredConfigFileIn(repoPath, relative) ?? '';
    } catch (error) {
      return `unreadable: ${error instanceof Error ? error.message : String(error)}`;
    }
  };
  return createHash('sha256')
    .update(read(PROJECT_MCP_FILE))
    .update('\0')
    .update(read(MCP_HOSTS_FILE))
    .digest('hex');
}

/** A builder's server references a variable 10db can't expand. Names the variable, never a value. */
export class YourMcpExpandError extends Error {
  override readonly name = 'YourMcpExpandError';
  /** The variable, or null for a `${` that names none. */
  readonly variable: string | null;

  constructor(variable: string | null) {
    super(
      variable === null
        ? 'it holds a "${" that names no variable'
        : `\${${variable}} is not set in the login environment`,
    );
    this.variable = variable;
  }
}

/**
 * Expands `${NAME}` and `${NAME:-default}` from `env`, any name, as Claude Code does for the builder's own
 * servers. An unset name with no default throws, and so does a result that still holds `${`.
 */
export function expandFrom(value: string, env: Readonly<Record<string, string>>): string {
  const result = value.replace(VARIABLE_REF, (_ref, name: string, fallback: string | undefined) => {
    // Own keys only, so `${constructor}` is unset rather than Object's.
    const found = Object.hasOwn(env, name) ? env[name] : undefined;
    if (found !== undefined) return found;
    if (fallback !== undefined) return fallback;
    throw new YourMcpExpandError(name);
  });
  if (result.includes('${')) throw new YourMcpExpandError(null);
  return result;
}

interface ExpandScope {
  readonly env: Readonly<Record<string, string>>;
  readonly approved: ReadonlySet<string>;
}

/**
 * Expands `${NAME}` and `${NAME:-default}` from the session environment, for approved names only. The
 * result may hold no `${`, so Claude Code can't expand anything more from its own environment.
 */
function expand(
  value: string,
  scope: ExpandScope,
  where: { readonly server: string; readonly field: string },
): string {
  const at = `.mcp.json server "${where.server}" (${where.field})`;
  const result = value.replace(VARIABLE_REF, (_ref, name: string, fallback: string | undefined) => {
    if (!scope.approved.has(name)) {
      throw new ProjectMcpError(
        `${at} references \${${name}}, which this project's approval of "${where.server}" doesn't cover. ` +
          'Approve the server again from its card to allow it.',
      );
    }
    const found = Object.hasOwn(scope.env, name) ? scope.env[name] : undefined;
    if (found !== undefined) return found;
    if (fallback !== undefined) return fallback;
    throw new ProjectMcpError(
      `${at} references \${${name}}, which is not set in the session environment. ` +
        `Export ${name} in your login shell and restart 10db, or write \${${name}:-default}.`,
    );
  });
  if (result.includes('${')) {
    throw new ProjectMcpError(
      `${at} still contains "\${" after expansion, which Claude Code would expand from its own environment.`,
    );
  }
  return result;
}

function expandMap(
  map: Readonly<Record<string, string>>,
  scope: ExpandScope,
  server: string,
  field: string,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(map).map(([key, value]) => [
      key,
      expand(value, scope, { server, field: `${field}.${key}` }),
    ]),
  );
}

/**
 * One approved server, expanded. A stdio server gets PATH, HOME and its declared `env`, plus its
 * sandbox's allowlist, and the hosts its approval names; its command and args hold no `${`
 * (`readRepoMcp`), so they pass as written.
 */
function resolveServer(
  server: RepoMcpServer,
  scope: ExpandScope,
  hosts: readonly string[],
): ProjectMcpServer {
  const { name, declared } = server;
  if ('command' in declared) {
    const { command } = declared;
    // Its sandbox runs it as `exec "$@"`, where a leading "-" would be read as an option of `exec`.
    if (command.startsWith('-')) {
      throw new ProjectMcpError(
        `.mcp.json server "${name}" (command) can't start with "-"; point it at a script instead.`,
      );
    }
    const base = Object.fromEntries(
      STDIO_BASE_ENV.flatMap((key) =>
        scope.env[key] === undefined ? [] : [[key, scope.env[key]]],
      ),
    );
    return {
      type: 'stdio',
      command,
      args: [...(declared.args ?? [])],
      env: { ...base, ...expandMap(declared.env ?? {}, scope, name, 'env') },
      hosts: [...hosts],
    };
  }
  return {
    type: declared.type,
    url: expand(declared.url, scope, { server: name, field: 'url' }),
    headers: declared.headers ? expandMap(declared.headers, scope, name, 'headers') : null,
  };
}

/**
 * Sorts the repo's servers by the builder's verdicts. Approved ones are expanded from the
 * session environment, with only the variables their approval names; the rest are left out and reported.
 * Nothing here stops the session from starting.
 */
export function resolveProjectMcp(input: {
  readonly repo: RepoMcp;
  readonly env: Readonly<Record<string, string>>;
  readonly approvalFor: (review: McpServerReview) => McpApproval | null;
}): ProjectMcp {
  const servers: Record<string, ProjectMcpServer> = {};
  const configHashes: Record<string, string> = {};
  const pending: McpServerReview[] = [];
  const denied: string[] = [];
  const failures: { name: string; message: string }[] = [];
  for (const server of input.repo.servers) {
    const approval = input.approvalFor(server.review);
    if (approval === null) {
      pending.push(server.review);
    } else if (approval.verdict === McpVerdict.Denied) {
      denied.push(server.name);
    } else {
      try {
        servers[server.name] = resolveServer(
          server,
          { env: input.env, approved: new Set(approval.variables) },
          approval.hosts,
        );
        configHashes[server.name] = server.review.configHash;
      } catch (error) {
        if (!(error instanceof ProjectMcpError)) throw error;
        failures.push({ name: server.name, message: error.message });
      }
    }
  }
  return { servers, configHashes, warnings: input.repo.warnings, pending, denied, failures };
}

/** The AWS profile a stdio server's `env` block names as a literal, else null: a `${` is read from the project env. */
function declaredAwsProfile(server: RepoMcpServer | undefined): string | null {
  return server === undefined ? null : awsProfileOf(server.declared);
}

/**
 * Swaps, in each approved stdio server whose declared env names a literal `AWS_PROFILE`, the profile
 * for that profile's short-lived credentials (and drops `AWS_DEFAULT_PROFILE`). The server sandbox
 * can't read `~/.aws`, and opening it would hand over the SSO token for every role the builder holds;
 * the credentials come from `exportAwsCredentials`, which runs outside the sandbox, and act as that
 * one role. A server whose export fails is left out and reported in `failures` with the error's
 * message. `AWS_REGION` and the rest of its env stay as declared.
 */
export async function withAwsCredentials(input: {
  readonly mcp: ProjectMcp;
  readonly repo: RepoMcp;
  /** The session env the exporter runs in: its PATH finds `aws` and its HOME finds `~/.aws`. */
  readonly env: Readonly<Record<string, string>>;
  readonly exportAwsCredentials: AwsCredentialsExporter;
}): Promise<ProjectMcp> {
  const exported = new Map<string, Promise<Record<string, string>>>();
  const servers: Record<string, ProjectMcpServer> = {};
  const failures = [...input.mcp.failures];
  for (const [name, server] of Object.entries(input.mcp.servers)) {
    const profile =
      server.type === 'stdio'
        ? declaredAwsProfile(input.repo.servers.find((s) => s.name === name))
        : null;
    if (server.type !== 'stdio' || profile === null) {
      servers[name] = server;
      continue;
    }
    let pending = exported.get(profile);
    if (pending === undefined) {
      pending = input.exportAwsCredentials(profile, input.env);
      exported.set(profile, pending);
    }
    try {
      const credentials = await pending;
      const kept = Object.entries(server.env).filter(
        ([key]) => key !== 'AWS_PROFILE' && key !== 'AWS_DEFAULT_PROFILE',
      );
      servers[name] = { ...server, env: { ...Object.fromEntries(kept), ...credentials } };
    } catch (error) {
      if (!(error instanceof AwsCredentialsError)) throw error;
      failures.push({ name, message: error.message });
    }
  }
  return { ...input.mcp, servers, failures };
}

/**
 * A line for the session's prompt when repo servers are left out, so the agent doesn't hunt for their
 * tools. `unsandboxed` names approved stdio servers left out because the session has no lane sandbox;
 * `instead` says what to do without them.
 */
export function skippedServersNote(
  mcp: ProjectMcp,
  unsandboxed: readonly string[] = [],
  instead = 'Work without them, or say in your handoff that the task needs one.',
): string | null {
  const skipped = [
    ...mcp.pending.map((r) => `${r.name} (waiting for the builder's approval)`),
    ...mcp.denied.map((name) => `${name} (denied by the builder)`),
    ...mcp.failures.map((f) => `${f.name} (its config can't be used as written)`),
    ...unsandboxed.map((name) => `${name} (it runs only in the lane sandbox, which is off)`),
  ];
  if (skipped.length === 0) return null;
  return (
    `Note from 10db: these MCP servers from the repo's .mcp.json are not in this session: ${skipped.join('; ')}. ` +
    `Don't look for their tools. ${instead}`
  );
}
