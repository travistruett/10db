import { InvalidError, ShapeId, ShapeReviewer } from '@10db/contracts';

// A Plan's reviewer that 10db starts as its own session, where the account's sessions run no subagents: one
// conversation per plan and lens, owned as `<ShapeId>:<reviewer>`.

/** The owner id of a plan's reviewer conversation for one lens. */
export function reviewerOwnerId(shapeId: ShapeId, slot: ShapeReviewer): string {
  return `${shapeId}:${slot}`;
}

const SLOTS: ReadonlySet<string> = new Set(Object.values(ShapeReviewer));
const isSlot = (text: string): text is ShapeReviewer => SLOTS.has(text);

/** The plan and lens a reviewer conversation's owner id names; InvalidError for any other text. */
export function parseReviewerOwnerId(text: string): {
  readonly shapeId: ShapeId;
  readonly slot: ShapeReviewer;
} {
  const at = text.lastIndexOf(':');
  const slot = at === -1 ? '' : text.slice(at + 1);
  const shapeId = ShapeId.safeParse(text.slice(0, at));
  if (!isSlot(slot) || !shapeId.success)
    throw new InvalidError(`${text} is not a Plan reviewer's owner id`);
  return { shapeId: shapeId.data, slot };
}
