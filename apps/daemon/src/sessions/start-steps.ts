import type { Clock } from '../clock';

/** The steps between Send and a session's first word, each named for what has just finished. */
export const StartStep = {
  /** The start began: a session still closing, a held folder or a paused account is waited out first. */
  Queued: 'queued',
  /** The digest and the pictures were made and the session row written. */
  Message: 'message',
  /** 10db's judge said whether it is ready. */
  Judge: 'judge',
  /** The project's MCP servers, hooks, skills and instructions were read. */
  Setup: 'setup',
  Sandbox: 'sandbox',
  /** The rest of the session was prepared: the repo's hooks, the broker and the prompt. */
  Prepared: 'prepared',
  /** The agent's process answered its first call; Claude Code loads its own plugins, hooks and skills by then. */
  Agent: 'agent',
  /** Codex: the account and workspace were checked. */
  Account: 'account',
  /** The settings or guard checks that gate the prompt passed. */
  Checks: 'checks',
  /** Claude: the claude.ai connector list was read. */
  Connectors: 'connectors',
  /** Claude: the MCP servers were registered and their sign-ins read. */
  McpServers: 'mcpServers',
  /** Codex: the skill folders were listed. */
  Skills: 'skills',
  /** Codex: the thread started. */
  Thread: 'thread',
  /** The prompt was handed to the agent. */
  Prompt: 'prompt',
  /** Claude: Claude Code's first init, after it has the prompt. */
  Init: 'init',
  /** The model's first word or step. */
  FirstOutput: 'firstOutput',
} as const;
export type StartStep = (typeof StartStep)[keyof typeof StartStep];

export interface StartTimes {
  /** From Send to the latest step marked. */
  readonly totalMs: number;
  /** What each step took; a step this start had no need of is absent. */
  readonly stepMs: Readonly<Partial<Record<StartStep, number>>>;
}

export interface StartTimer {
  /** `step` has just finished. A step heard again, as when the agent is started twice, adds to its time. */
  mark(step: StartStep): void;
  times(): StartTimes;
}

/** Times one session start from `sentAt`, the moment its message was sent. */
export function startTimer(clock: Clock, sentAt: Date): StartTimer {
  const stepMs: Partial<Record<StartStep, number>> = {};
  let last = sentAt.getTime();
  return {
    mark(step) {
      const now = clock.now().getTime();
      stepMs[step] = (stepMs[step] ?? 0) + (now - last);
      last = now;
    },
    times: () => ({ totalMs: last - sentAt.getTime(), stepMs: { ...stepMs } }),
  };
}
