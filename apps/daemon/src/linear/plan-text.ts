import { cutAtLine, oneLineOf, plainBody } from './issue-description';

/** The most of one issue's body a Plan session is given. */
export const PLAN_ISSUE_MAX = 4_000;
/** The most a Plan session's opening message holds of its issues, bodies and headings together. */
export const PLAN_TOTAL_MAX = 60_000;

export interface PlanIssue {
  readonly key: string;
  readonly title: string;
  readonly id: string;
  readonly url: string;
  readonly status: string;
  readonly project: string | null;
  readonly milestone: string | null;
  readonly blockedBy: readonly string[];
  readonly body: string;
}

/** The fence's own closing tag cannot appear in what it holds. */
const defanged = (text: string): string =>
  text.replace(/<(\/?)linear-issues/giu, '&lt;$1linear-issues');

function blockOf(issue: PlanIssue): string {
  const body = plainBody(issue.body).trim();
  const shown =
    body.length <= PLAN_ISSUE_MAX
      ? body
      : `${cutAtLine(body, PLAN_ISSUE_MAX)}\n[Cut at ${String(PLAN_ISSUE_MAX)} characters: the rest of ${issue.key} is in Linear.]`;
  return defanged(
    [
      `### ${issue.key}: ${oneLineOf(issue.title)}`,
      `Linear id: ${issue.id}`,
      `Url: ${issue.url}`,
      `Status: ${oneLineOf(issue.status)}`,
      issue.project === null ? '' : `Project: ${oneLineOf(issue.project)}`,
      issue.milestone === null ? '' : `Milestone: ${oneLineOf(issue.milestone)}`,
      issue.blockedBy.length === 0 ? '' : `Blocked by: ${issue.blockedBy.join(', ')}`,
      '',
      shown === '' ? '(no description)' : shown,
    ]
      .filter((line, at, all) => line !== '' || all[at - 1] !== '')
      .join('\n'),
  );
}

/**
 * The issues' text for a Plan session, as data: each issue's body is cut to `PLAN_ISSUE_MAX` and the whole to
 * `PLAN_TOTAL_MAX`, each cut says so, and an issue that did not fit is named at the end. A line of the titles of the
 * issues it carries comes first.
 */
export function planText(issues: readonly PlanIssue[]): string {
  const blocks: string[] = [];
  const titles: string[] = [];
  const left: string[] = [];
  let used = 0;
  for (const issue of issues) {
    const block = blockOf(issue);
    if (blocks.length > 0 && used + block.length > PLAN_TOTAL_MAX) left.push(issue.key);
    else {
      blocks.push(block);
      titles.push(`${issue.key}: ${oneLineOf(issue.title)}`);
      used += block.length + 2;
    }
  }
  // The titles open the data, for only the issues it carries, so nothing of an issue's text sits outside the fence.
  blocks.unshift(defanged(`Issues: ${titles.join('; ')}.`));
  if (left.length > 0)
    blocks.push(
      `[Left out, too much text for one message: ${left.join(', ')}. Ask me to plan them separately.]`,
    );
  return blocks.join('\n\n');
}
