import {
  ConversationItemKind,
  parseItemBody,
  type ConversationId,
  type ConversationState,
} from '@10db/contracts';
import type { ConversationRow } from '@10db/db';
import type { ExploreModel, ExploreOwnerHooks, TurnEnd } from './explore-hooks';

// The hooks an owner shares when each of its conversations is one run of its own.

interface RunSink {
  startFailed(conversationId: ConversationId, message: string): void;
  turnEnded(conv: ConversationRow, end: TurnEnd): void;
  stateChanged(conv: ConversationRow, to: ConversationState): void;
}

export function runOwnerHooks(owner: {
  readonly runs: RunSink;
  readonly describe: (conv: ConversationRow) => { readonly view: ExploreModel };
  readonly build: ExploreOwnerHooks['spec'];
}): Pick<ExploreOwnerHooks, 'spec' | 'describeModel' | 'outgoing' | 'onTurnEnded' | 'onState'> {
  const { runs, describe, build } = owner;
  const startFailed = (conv: ConversationRow, error: unknown): void => {
    runs.startFailed(conv.id, error instanceof Error ? error.message : String(error));
  };
  return {
    async spec(conv, start) {
      try {
        return await build(conv, start);
      } catch (error) {
        // The run fails with the real reason, whichever step of the start threw.
        startFailed(conv, error);
        throw error;
      }
    },

    describeModel(conv) {
      try {
        return describe(conv).view;
      } catch (error) {
        startFailed(conv, error);
        throw error;
      }
    },

    outgoing(_conv, item) {
      const text =
        item.kind === ConversationItemKind.Message ? parseItemBody(item.kind, item.body).text : '';
      return { text, images: [], blocks: [], sent: () => undefined };
    },

    onTurnEnded(conv, end) {
      runs.turnEnded(conv, end);
      return Promise.resolve();
    },

    onState(conv, to) {
      runs.stateChanged(conv, to);
    },
  };
}

/** A run's release, done once however often it is asked: it ends the preparation and gives it back. */
export function releaseOnce(
  ending: AbortController,
  prepared: { release(): Promise<void> } | null,
): () => Promise<void> {
  let released: Promise<void> | null = null;
  return () => {
    released ??= (async () => {
      ending.abort();
      await prepared?.release();
    })();
    return released;
  };
}
