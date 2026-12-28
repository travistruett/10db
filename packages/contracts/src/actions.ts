import { z } from 'zod';

/** Who may do an action over the API. */
export const ActionWho = {
  /** An agent may. */
  Agent: 'agent',
  /** An agent may, but `yours` names what it may not send. */
  Partly: 'partly',
  /** An agent may, on the second call: the first answers what would go and a code. */
  AskFirst: 'ask_first',
  /** Only the builder, in the 10db app or on a paired device. */
  Builder: 'builder',
} as const;
export type ActionWho = (typeof ActionWho)[keyof typeof ActionWho];

/** A JSON Schema document, as `z.toJSONSchema` writes one. */
export const JsonSchema = z.record(z.string(), z.unknown());
export type JsonSchema = z.infer<typeof JsonSchema>;

/** One action in the list: its name, one plain line of what it does and who may do it. */
export const ActionListItem = z.object({
  /** `<area>.<verb-noun>`, such as `knowledge.set-places`. */
  name: z.string(),
  says: z.string(),
  who: z.enum(ActionWho),
  /** Whether it only reads. */
  reads: z.boolean(),
  /** Why it is the builder's, in words that finish "Only you can do this: "; null unless it is. */
  because: z.string().nullable(),
});
export type ActionListItem = z.infer<typeof ActionListItem>;

/** `GET /actions?q=<words>`: the actions whose name or line holds every word. `format` changes with its shape. */
export const ActionListDto = z.object({
  format: z.literal(1),
  actions: z.array(ActionListItem),
});
export type ActionListDto = z.infer<typeof ActionListDto>;

/** How an action takes its input: a JSON object, a multipart form, or one file's bytes as the whole body. */
export const ActionBodyKind = { Json: 'json', Form: 'form', File: 'file' } as const;
export type ActionBodyKind = (typeof ActionBodyKind)[keyof typeof ActionBodyKind];

/** `GET /actions/:name`: one action, with what a caller needs to send it. */
export const ActionDto = ActionListItem.extend({
  method: z.string(),
  /** The route's path, with each id as `:name`. */
  path: z.string(),
  /** The ids the path names, in order. */
  params: z.array(z.string()),
  /** What an agent may not send, in words. */
  yours: z.string().nullable(),
  /** Whether its body takes `dryRun`, which answers what would change and writes nothing. */
  dryRun: z.boolean(),
  /** What an agent's answer leaves out, in words. */
  trims: z.string().nullable(),
  body: z
    .object({
      kind: z.enum(ActionBodyKind),
      /** Null for a file. */
      schema: JsonSchema.nullable(),
      /** The form's fields that are files. */
      files: z.array(z.string()),
    })
    .nullable(),
  query: JsonSchema.nullable(),
});
export type ActionDto = z.infer<typeof ActionDto>;

/** The header that carries a `ConfirmFirstDto`'s code on the second call. */
export const CONFIRM_HEADER = 'x-10db-confirm';

/**
 * The 409 an agent gets from an action that asks first. Nothing has changed: `goes` says what would, a thing or a
 * count on each line, and the same call with `code` in `CONFIRM_HEADER` does it once.
 */
export const ConfirmFirstDto = z.strictObject({
  error: z.literal('confirm'),
  message: z.string(),
  goes: z.array(z.string()).min(1),
  code: z.string(),
});
export type ConfirmFirstDto = z.infer<typeof ConfirmFirstDto>;
