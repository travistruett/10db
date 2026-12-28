import type { RequiredChecksDto } from '@10db/contracts';
import type { RequiredChecks } from '../github';

/** What a batch stores of its pull request's required checks. */
export function requiredOf({
  state,
  failing,
  pending,
  cancelled,
}: RequiredChecks): RequiredChecksDto {
  return { state, failing, pending, cancelled };
}

/** The same with the head the read was of: a landing credits the checks only on the head that merged. */
export function storedRequired(read: RequiredChecks, head: string | null): RequiredChecksDto {
  return { ...requiredOf(read), ...(head === null ? {} : { head }) };
}
