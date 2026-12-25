import type { ToolCallView } from '@10db/contracts';
import type { ReactNode } from 'react';

// What the conversation kit draws: a view model each screen maps its own messages to, so the kit
// reads no wire type and no harness. Who denied a tool call is the call's own `deniedBy`.

export type ConversationEntry =
  | {
      readonly kind: 'builder';
      readonly id: string;
      /** The words, without an agent's mark. */
      readonly text: string;
      /** Whether an agent wrote it on the builder's behalf, which the panel says above the words. */
      readonly agents?: boolean;
      /** Pictures or mention chips the screen draws under the text. */
      readonly extra: ReactNode | null;
    }
  | {
      readonly kind: 'reply';
      readonly id: string;
      readonly text: string;
      readonly partial: boolean;
      /** Still arriving: drawn block by block until the stored reply replaces it. */
      readonly streaming?: boolean;
    }
  | {
      readonly kind: 'reasoning';
      readonly id: string;
      readonly text: string;
      readonly durationMs: number | null;
      /** Still arriving: drawn as dim live text under "Thinking" until the stored item replaces it. */
      readonly streaming?: boolean;
    }
  | { readonly kind: 'tool'; readonly id: string; readonly call: ToolCallView }
  | {
      readonly kind: 'notice';
      readonly id: string;
      readonly text: string;
      /** What the line is about, drawn in mono after `text`, then `tail`. */
      readonly call?: string;
      readonly tail?: string;
      /** `allowed` and `refused` are an answered ask: a green check, a red cross. */
      readonly tone: 'info' | 'error' | 'allowed' | 'refused';
      /** A button after the line, such as Continue on a stopped session. */
      readonly action?: { readonly label: string; readonly onClick: () => void };
    }
  /** A dim line closing an agent's turn: "Worked for 1m 12s". */
  | { readonly kind: 'turn_length'; readonly id: string; readonly text: string }
  | {
      readonly kind: 'divider';
      readonly id: string;
      readonly text: string;
      readonly action: { readonly label: string; readonly onClick: () => void } | null;
    }
  /** A screen's own row, such as Plan's screenshot. */
  | { readonly kind: 'custom'; readonly id: string; readonly render: () => ReactNode };

export type ToolEntry = Extract<ConversationEntry, { kind: 'tool' }>;
