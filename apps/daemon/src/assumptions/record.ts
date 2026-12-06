import type { AssumptionDto, AssumptionInput } from '@10db/contracts';
import { insertAssumption, type WriteContext } from '@10db/db';

/**
 * Records, in the caller's write, what a lane assumed when it asked a question. A question folded
 * into an open identical card of the same lane returns the row already there.
 */
export function recordAssumption(ctx: WriteContext, a: AssumptionInput): AssumptionDto {
  return insertAssumption(ctx, a);
}
