import { describe, expect, it } from 'vitest';
import { COMMENT_NOT_BUILT, REFUSED_CALL } from './reporter-guard';
import { unrecordedReason, type LeftOpen } from './unrecorded-reason';

const nothing: LeftOpen = {
  staged: false,
  commentRefusal: null,
  reportRefusal: null,
  failedCall: null,
};

describe('why a run left an update open', () => {
  it.each<[string, Partial<LeftOpen>, string]>([
    [
      'a changed comment',
      { staged: true, commentRefusal: `${REFUSED_CALL}${COMMENT_NOT_BUILT} Call it again.` },
      'The agent changed the comment 10db wrote, so 10db did not let it out',
    ],
    [
      'another refused write',
      { staged: true, commentRefusal: `${REFUSED_CALL}body must be a string.` },
      "10db refused the agent's save_comment: body must be a string.",
    ],
    [
      'a comment never sent',
      { staged: true, failedCall: { tool: 'get_issue', error: 'boom' } },
      '10db wrote the comment, but the agent stopped before sending it to Linear',
    ],
    [
      'a report 10db could not take, before a failed read',
      {
        reportRefusal: 'the comment it gave was too short',
        failedCall: { tool: 'get_issue', error: 'boom' },
      },
      "10db could not take the agent's comment: the comment it gave was too short",
    ],
    [
      'a failed Linear call',
      { failedCall: { tool: 'get_issue', error: 'Entity not found:\n Issue' } },
      'Linear answered get_issue with an error: Entity not found: Issue',
    ],
    // A refusal says nothing about an update whose comment was never built.
    [
      'nothing handed over',
      { commentRefusal: `${REFUSED_CALL}body must be a string.` },
      'The agent stopped without giving 10db a comment for this update',
    ],
  ])('%s', (_name, seen, reason) => {
    expect(unrecordedReason({ ...nothing, ...seen })).toBe(reason);
  });
});
