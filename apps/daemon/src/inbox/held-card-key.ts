import type { WorkstreamId } from '@10db/contracts';

/** The fold key prefix of the card a run held on its branch waits on. */
export const HELD_CARD_KEY_PREFIX = 'held:';

/** A run has one live held card. */
export const heldCardKey = (id: WorkstreamId): string => `${HELD_CARD_KEY_PREFIX}${id}`;
