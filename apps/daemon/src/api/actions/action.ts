import { ActionWho } from '@10db/contracts';
import type { z } from 'zod';

/** Who may call a route. */
export const Who = {
  ...ActionWho,
  /** How the 10db window works inside: not an action, so no list shows it. */
  Window: 'window',
} as const;
export type Who = (typeof Who)[keyof typeof Who];

/** Why an action is the builder's alone, in words that finish "Only you can do this: ". */
export const Because = {
  Secret: 'it handles sign-ins and secrets',
  Reach: 'it decides who can reach this Mac or answer for you',
  Limit: 'it changes what agents may do, spend or send out',
  Approval: 'it is an approval meant for you',
} as const;
export type Because = (typeof Because)[keyof typeof Because];

export type ActionBody =
  | {
      readonly kind: 'json' | 'form';
      /** The schema the route parses its body with: the same object, never a copy. */
      readonly schema: z.ZodType;
      /** The form's fields that are files. */
      readonly files?: readonly string[];
    }
  /** The body is the file's bytes. */
  | { readonly kind: 'file' };

export interface Action {
  /** `<area>.<verb-noun>`, such as `knowledge.set-places`: unique, at most 40 characters. */
  readonly name: string;
  /** What it does: one plain line, sentence case, no full stop. */
  readonly says: string;
  /**
   * What an agent did by it, to follow "An agent " in Activity: past tense, no full stop. Set for a change an agent
   * may make that isn't `quiet`, and only then.
   */
  readonly did?: string;
  readonly who: Who;
  /** Set for `Builder`, and only then. */
  readonly because?: Because;
  /** What an agent may not send, in words: for `Partly`, and for `AskFirst` with a body rule. */
  readonly yours?: string;
  /** What an agent's answer leaves out, in words. */
  readonly trims?: string;
  readonly body?: ActionBody;
  readonly query?: z.ZodType;
  /** Its body takes `dryRun`, and the answer to one says `dryRun: true`. */
  readonly dryRun?: true;
  /**
   * An agent's call of it leaves no line for its `did`: it leaves one of its own that names the agent, or it keeps
   * nothing and changes nothing the builder would see later, such as reading a folder.
   */
  readonly quiet?: true;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Actions by the route that does them: `<METHOD> <path as registered>`. */
export type Actions = Readonly<Record<`${Method} /${string}`, Action>>;
