import { z } from 'zod';
import { TaskId } from './ids';

/** The Linear workspace and viewer an immutable read credential belongs to. */
export const LinearReadIdentity = z.strictObject({
  workspaceId: z.string().min(1),
  workspaceName: z.string().min(1),
  viewerId: z.string().min(1),
  viewerName: z.string().min(1),
});
export type LinearReadIdentity = z.infer<typeof LinearReadIdentity>;

/** One workflow state as Linear orders and categorizes it. */
export const LinearReadState = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.string().min(1),
  position: z.number(),
});
export type LinearReadState = z.infer<typeof LinearReadState>;

/** One visible team and its complete workflow. */
export const LinearReadTeam = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  states: z.array(LinearReadState),
});
export type LinearReadTeam = z.infer<typeof LinearReadTeam>;

/** The live identity and state of one issue found by UUID. */
export const LinearReadIssue = z.strictObject({
  id: z.string().min(1),
  identifier: z.string().min(1),
  teamId: z.string().min(1),
  state: LinearReadState,
});
export type LinearReadIssue = z.infer<typeof LinearReadIssue>;

/** Saved metadata for an immutable credential kept outside SQLite. */
export const LinearReadConnection = LinearReadIdentity.extend({ id: z.string().min(1) });
export type LinearReadConnection = z.infer<typeof LinearReadConnection>;

/** The project's selected connection and every connection available for explicit reuse. */
export const LinearReadsDto = z.strictObject({
  revision: z.number().int().nonnegative(),
  current: LinearReadConnection.nullable(),
  /** A binding exists but no usable connection remains. Only an explicit disconnect restores MCP. */
  unavailable: z.boolean(),
  connections: z.array(LinearReadConnection),
});
export type LinearReadsDto = z.infer<typeof LinearReadsDto>;

/** A revision-guarded connection edit. Secrets are accepted only for a new immutable connection. */
export const LinearReadsInput = z.discriminatedUnion('action', [
  z.strictObject({
    revision: z.number().int().nonnegative(),
    action: z.literal('connect'),
    apiKey: z.string().min(1).max(4096),
  }),
  z.strictObject({
    revision: z.number().int().nonnegative(),
    action: z.literal('select'),
    connectionId: z.string().min(1),
  }),
  z.strictObject({
    revision: z.number().int().nonnegative(),
    action: z.literal('disconnect'),
  }),
]);
export type LinearReadsInput = z.infer<typeof LinearReadsInput>;

/** A live read of visible workflows and the project's exact linked issue UUIDs. */
export const LinearReadCheckDto = z.strictObject({
  revision: z.number().int().nonnegative(),
  teams: z.array(LinearReadTeam),
  links: z.array(
    z.strictObject({
      taskId: TaskId,
      key: z.string().min(1),
      issue: LinearReadIssue.nullable(),
    }),
  ),
});
export type LinearReadCheckDto = z.infer<typeof LinearReadCheckDto>;
