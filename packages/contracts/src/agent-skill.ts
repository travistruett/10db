import { z } from 'zod';

/** The header the 10db-task skill sends with every call, carrying its `VERSION`. */
export const SKILL_VERSION_HEADER = 'x-10db-skill-version';

/**
 * The file in the daemon's data dir holding the skill's own bearer token, made fresh at each start. A call that
 * presents it is an agent's, never the builder's; the window reads only `ui-token`.
 */
export const AGENT_SKILL_TOKEN_FILE = 'agent-skill-token';

/**
 * The skill's way in when its sandbox blocks the daemon's port, as Codex's workspace-write mode does (no network,
 * loopback included): a folder the daemon makes in its own temp dir and names in `daemon.json` as `mailbox`. The
 * skill writes `<id>.body` when the call has one, then `<id>.req.json` by rename; the daemon answers with
 * `<id>.res.json`, also by rename. A request runs through the API's own guards and needs the skill's token.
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
  headers: z.record(z.string(), z.string()),
  hasBody: z.boolean(),
});
export type SkillMailboxRequest = z.infer<typeof SkillMailboxRequest>;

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
});
export type AgentSkillLink = z.infer<typeof AgentSkillLink>;

export const AgentSkillStatus = z.object({
  enabled: z.boolean(),
  installable: z.union([z.literal(true), z.object({ reason: z.enum(AgentSkillNotInstallable) })]),
  /** The version this daemon ships; null when it ships none. */
  version: z.string().nullable(),
  /** The version of the copy in `installedPath`; null when there is none. */
  installedVersion: z.string().nullable(),
  installedPath: z.string(),
  links: z.array(AgentSkillLink),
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
