/** The tool an agent runs in. */
export const AgentClient = { ClaudeCode: 'claude-code', Codex: 'codex', Other: 'other' } as const;
export type AgentClient = (typeof AgentClient)[keyof typeof AgentClient];

/** The header an agent's tool names itself in. A claim, which nothing checks and nothing is allowed by. */
export const AGENT_CLIENT_HEADER = 'x-10db-client';
