import { z } from 'zod';

/** The header the 10db-task skill sends with every call, carrying its `VERSION`. */
export const SKILL_VERSION_HEADER = 'x-10db-skill-version';

/**
 * The file in the daemon's data dir holding the agents' bearer token (the 10db-task skill's and the builder
 * bridge's), made fresh at each start. A call that presents it is an agent's, never the builder's; the installed
 * app's window holds a token of its own that no file has.
 */
export const AGENT_SKILL_TOKEN_FILE = 'agent-skill-token';

/**
 * The skill's way in when its sandbox blocks the daemon's port, as Codex's workspace-write mode does (no network,
 * loopback included): a folder the daemon makes in its own temp dir and names in `daemon.json` as `mailbox`. The
 * skill writes `<id>.body` when the call has one, then `<id>.req.json` by rename; the daemon answers with
 * `<id>.res.json`, also by rename. A request runs through the API's own guards and needs the skill's token.
 *
 * Other processes of this user can read the folder, so the token is never written there: a request carries a
 * signature made with it (`skillMailboxSigningText`), good for that one request and id.
 */
export const SkillMailboxFile = {
  Request: '.req.json',
  Body: '.body',
  Response: '.res.json',
} as const;

/** A mailbox request's id: the stem of its three file names. */
export const SkillMailboxId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

export const SkillMailboxRequest = z.strictObject({
  method: z.string().regex(/^[A-Z]{1,16}$/),
  /** The path and query on the daemon's API, never a URL: one leading slash. */
  path: z.string().regex(/^\/(?![/\\])/),
  /** Never `authorization`: the daemon drops one, and adds the skill's own when the signature holds. */
  headers: z.record(z.string(), z.string()),
  hasBody: z.boolean(),
  /** When the skill wrote the request, in epoch milliseconds; an old one is not taken as the skill's. */
  sentAt: z.int(),
  /** HMAC-SHA256 of `skillMailboxSigningText`, keyed with the skill's token, in hex. */
  signature: z.string().regex(/^[0-9a-f]{64}$/),
});
export type SkillMailboxRequest = z.infer<typeof SkillMailboxRequest>;

/**
 * The text a mailbox request's signature covers: its id, so it is good once, and everything the daemon acts on.
 * `bodySha256` is the body's SHA-256 in hex, or empty with no body.
 */
export function skillMailboxSigningText(request: {
  readonly id: string;
  readonly sentAt: number;
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly bodySha256: string;
}): string {
  const headers = Object.entries(request.headers)
    .map(([name, value]): [string, string] => [name.toLowerCase(), value])
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify([
    request.id,
    request.sentAt,
    request.method,
    request.path,
    headers,
    request.bodySha256,
  ]);
}

export const SkillMailboxResponse = z.strictObject({
  status: z.int().min(100).max(599),
  /** The response's body, base64. */
  body: z.base64(),
});
export type SkillMailboxResponse = z.infer<typeof SkillMailboxResponse>;

/** The agent tools 10db links its skill into: Claude Code's `~/.claude/skills`, Codex's `~/.agents/skills`. */
export const AgentSkillTool = { ClaudeCode: 'claude_code', Codex: 'codex' } as const;
export type AgentSkillTool = (typeof AgentSkillTool)[keyof typeof AgentSkillTool];

/**
 * What is at one link path: 10db's link, nothing, a link of someone else's (left as it is), or a real folder
 * or file (left as it is).
 */
export const AgentSkillLinkState = {
  Linked: 'linked',
  Missing: 'missing',
  PointsElsewhere: 'points_elsewhere',
  InTheWay: 'in_the_way',
} as const;
export type AgentSkillLinkState = (typeof AgentSkillLinkState)[keyof typeof AgentSkillLinkState];

/** Why this daemon installs nothing: it runs from source, or on a data dir other than the app's. */
export const AgentSkillNotInstallable = {
  FromSource: 'from_source',
  OtherDataDir: 'other_data_dir',
} as const;
export type AgentSkillNotInstallable =
  (typeof AgentSkillNotInstallable)[keyof typeof AgentSkillNotInstallable];

export const AgentSkillLink = z.object({
  tool: z.enum(AgentSkillTool),
  path: z.string(),
  state: z.enum(AgentSkillLinkState),
  /** The link's own text when it points somewhere else; null otherwise. */
  target: z.string().nullable(),
  /** The real path of the link's parent folder when that folder is itself a link (a dotfiles repo); null otherwise. */
  parentLink: z.string().nullable(),
});
export type AgentSkillLink = z.infer<typeof AgentSkillLink>;

/**
 * The rules the builder keeps for every project (the principles that target `you`), as one file under their home
 * for their own sessions outside 10db. Claude Code loads it from `RULES_LINK`; the builder's MCP server names it to the
 * tools that load no such file.
 */
export const RULES_FILE = '.10db/rules/all-projects.md';
/** Where `RULES_FILE` is linked under the home: Claude Code loads every file in `~/.claude/rules` in every project. */
export const RULES_LINK = '.claude/rules/10db.md';

/** The name 10db's MCP server has in an agent tool's own settings; an entry of another command keeps it. */
export const BUILDER_MCP_SERVER = '10db-builder';

/**
 * What 10db did about its MCP server in one agent tool's settings: not looked yet, added it, left it out (the
 * switch is off), left alone an entry of that name that is the builder's, theirs from the start or 10db's with a
 * change of theirs, found no such tool in use here, or could not.
 */
export const AgentServerState = {
  Checking: 'checking',
  Added: 'added',
  NotAdded: 'not_added',
  LeftAsIs: 'left_as_is',
  NotInstalled: 'not_installed',
  Failed: 'failed',
} as const;
export type AgentServerState = (typeof AgentServerState)[keyof typeof AgentServerState];

export const AgentServer = z.object({
  tool: z.enum(AgentSkillTool),
  state: z.enum(AgentServerState),
  /** Why it failed, in words; null for every other state. */
  reason: z.string().nullable(),
});
export type AgentServer = z.infer<typeof AgentServer>;

export const AgentSkillStatus = z.object({
  enabled: z.boolean(),
  installable: z.union([z.literal(true), z.object({ reason: z.enum(AgentSkillNotInstallable) })]),
  /** The version this daemon ships; null when it ships none. */
  version: z.string().nullable(),
  /** The version of the installed copy; null when there is none. */
  installedVersion: z.string().nullable(),
  links: z.array(AgentSkillLink),
  /** The link to `RULES_FILE`, and whether that file is there; null where this daemon keeps none, or is too old to say. */
  rules: AgentSkillLink.omit({ tool: true })
    .extend({ written: z.boolean() })
    .nullable()
    .default(null),
  /** 10db's MCP server in each agent tool; empty where this daemon registers none, or is too old to say. */
  servers: z.array(AgentServer).default([]),
  /** The last install's failure, in words; null when it succeeded or never ran. */
  error: z.string().nullable(),
});
export type AgentSkillStatus = z.infer<typeof AgentSkillStatus>;

export const AgentSkillInput = z.object({ enabled: z.boolean() });
export type AgentSkillInput = z.infer<typeof AgentSkillInput>;

/** What the skill prints about itself: the version the daemon ships and the app's build commit. */
export const AgentSkillInfo = z.object({
  version: z.string().nullable(),
  appCommit: z.string().nullable(),
});
export type AgentSkillInfo = z.infer<typeof AgentSkillInfo>;
