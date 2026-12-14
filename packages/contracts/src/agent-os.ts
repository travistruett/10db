import { z } from 'zod';
import { PrincipleStatement, TopicKey } from './knowledge';

/** Whether 10db can read the builder's principles from the agent-os folder. */
export const AgentOsState = {
  Found: 'found',
  /** No `principles.md` at the folder. */
  NotFound: 'not_found',
  /** The file is there, and 10db can't read principles from its layout. */
  Unreadable: 'unreadable',
} as const;
export type AgentOsState = (typeof AgentOsState)[keyof typeof AgentOsState];

export const AgentOsStatus = z.object({
  /** The folder 10db reads; it never writes there. */
  folder: z.string(),
  state: z.enum(AgentOsState),
  /** How many principles the file names. */
  principles: z.number().int().nonnegative(),
});
export type AgentOsStatus = z.infer<typeof AgentOsStatus>;

/** A folder to read, or null for the default. */
export const AgentOsInput = z.object({ folder: z.string().trim().min(1).nullable() });
export type AgentOsInput = z.infer<typeof AgentOsInput>;

/** A principle as agent-os states it. Its words may be longer than a Knowledge record holds. */
export const AgentOsPrinciple = z.object({
  topicKey: TopicKey,
  title: z.string(),
  statement: z.string().min(1),
});
export type AgentOsPrinciple = z.infer<typeof AgentOsPrinciple>;

/** One principle whose agent-os words are not what Knowledge says. */
export const AgentOsRow = AgentOsPrinciple.extend({
  /** The All Projects record's words; null when there is no record under the key. */
  recorded: z.string().nullable(),
});
export type AgentOsRow = z.infer<typeof AgentOsRow>;

/** The `detail` key of the card that lists what differs. */
export const AGENT_OS_DETAIL = 'agentOs';

export const AgentOsDetail = z.object({ rows: z.array(AgentOsRow).min(1) });
export type AgentOsDetail = z.infer<typeof AgentOsDetail>;

/**
 * Take agent-os's words for one principle. `statement` is what the card showed, so words that changed
 * since are never written unread.
 */
export const AgentOsApply = z.object({ topicKey: TopicKey, statement: PrincipleStatement });
export type AgentOsApply = z.infer<typeof AgentOsApply>;
