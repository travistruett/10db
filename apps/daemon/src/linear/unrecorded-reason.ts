import { clipText } from '@10db/contracts';
import { COMMENT_NOT_BUILT, REFUSED_CALL } from './reporter-guard';

// Pure: why a reporter run left one update open, in words for the builder's Inbox card. The cause comes first,
// since the card's title keeps only the start of it.

/** The most of a Linear error a reason carries. */
const ERROR_CHARS = 200;
/** The reason when nothing the run saw explains the update it left. */
export const NOTHING_GIVEN = 'The agent stopped without giving 10db a comment for this update';

/** What a run saw happen to one update it left open. */
export interface LeftOpen {
  /** 10db built the update's comment and the guard has not let it out. */
  readonly staged: boolean;
  /** The guard's reason for the run's last refused `save_comment`. */
  readonly commentRefusal: string | null;
  /** Why 10db took no comment from the update's last `report_linear_post`, in the builder's words. */
  readonly reportRefusal: string | null;
  /** The run's last Linear call that failed. */
  readonly failedCall: { readonly tool: string; readonly error: string } | null;
}

export function unrecordedReason(seen: LeftOpen): string {
  if (seen.staged) {
    const refusal = seen.commentRefusal;
    if (refusal === null)
      return '10db wrote the comment, but the agent stopped before sending it to Linear';
    const why = refusal.startsWith(REFUSED_CALL) ? refusal.slice(REFUSED_CALL.length) : refusal;
    return why.startsWith(COMMENT_NOT_BUILT)
      ? 'The agent changed the comment 10db wrote, so 10db did not let it out'
      : `10db refused the agent's save_comment: ${why}`;
  }
  if (seen.reportRefusal !== null)
    return `10db could not take the agent's comment: ${seen.reportRefusal}`;
  if (seen.failedCall !== null) {
    const error = clipText(seen.failedCall.error.replace(/\s+/g, ' ').trim(), ERROR_CHARS);
    return `Linear answered ${seen.failedCall.tool} with an error: ${error}`;
  }
  return NOTHING_GIVEN;
}
