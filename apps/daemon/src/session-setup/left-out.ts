import type { TrustSwitchKey } from '@10db/contracts';

/** Something of the builder's or the project's setup that a session starts without, and why. */
export interface LeftOut {
  readonly what: string;
  readonly why: string;
  /** The Trust switch whose setup this came from, where the producer knows it. */
  readonly from?: TrustSwitchKey;
  /** True for a reason the builder would expect (a duplicate name, 10db's own skill or server). */
  readonly expected?: boolean;
}

/**
 * The note a session's prompt ends with: one line per item in order, except the items the builder would
 * expect left out: those they turned off are named together on one line, and the rest on one last line; null
 * when nothing was left out.
 */
export function leftOutNote(items: readonly LeftOut[]): string | null {
  if (items.length === 0) return null;
  const switchedOff = SWITCHED_OFF_REASONS.map((reason) => ({
    reason,
    names: items.filter((i) => i.why === reason).map((i) => i.what),
  })).filter((group) => group.names.length > 0);
  const expected = items.filter(
    (i) => !SWITCHED_OFF_REASONS.includes(i.why) && isExpectedReason(i.why),
  );
  return [
    'Note from 10db: left out of this session:',
    ...items.filter((i) => !isExpectedReason(i.why)).map((i) => `- ${i.what}: ${i.why}`),
    ...switchedOff.map((group) => `- ${group.reason}: ${group.names.join(', ')}`),
    ...(expected.length > 0
      ? [
          `- already loaded under the same name, or 10db's own: ${expected.map((i) => i.what).join(', ')}`,
        ]
      : []),
  ].join('\n');
}

/** Why 10db's own skill is never loaded from the builder's folders. */
export const OWN_SKILL_REASON =
  "10db's own skill is for agents outside 10db; a session here has 10db's tools instead, so it never comes along";

/** Why the MCP server 10db adds to the builder's Claude Code and Codex is never loaded from their settings. */
export const OWN_SERVER_REASON =
  "10db's own server is for agents outside 10db; a session here has 10db's tools instead, so it never comes along";

/** Why an item the builder turned off for the project by hand is left out. */
export const SWITCHED_OFF_REASON = 'turned off in Settings › Trust';

/** Why an MCP server the builder turned off for the project by hand is left out. */
export const MCP_SWITCHED_OFF_REASON = 'turned off in Settings › MCP Servers';

const SWITCHED_OFF_REASONS: readonly string[] = [SWITCHED_OFF_REASON, MCP_SWITCHED_OFF_REASON];

/** A name already taken by an earlier skill or plugin, as the setup says it. */
const DUPLICATE_NAME = /^an? (skill|plugin) named .+ is already loaded/;

/** Whether the builder would expect a setup to leave something out for this reason, so it is shown quietly. */
export function isExpectedReason(why: string): boolean {
  return (
    why === OWN_SKILL_REASON ||
    why === OWN_SERVER_REASON ||
    SWITCHED_OFF_REASONS.includes(why) ||
    DUPLICATE_NAME.test(why)
  );
}

/** `items`, each marked with the switch that brought it and whether its reason is expected. */
export function leftOutFrom(from: TrustSwitchKey, items: readonly LeftOut[]): LeftOut[] {
  return items.map((item) => ({ ...item, from, expected: isExpectedReason(item.why) }));
}
