import {
  AccountKind,
  JudgeKind,
  Provider,
  ResearchSearchMode,
  type AgentCapabilitiesDto,
} from '@10db/contracts';

/**
 * The web a run has on an account. Claude's WebSearch and WebFetch are judged by auto mode, so without it a
 * run has none; Bedrock has WebFetch only (Claude Code has no WebSearch there); Codex's live search runs at
 * OpenAI with no call for 10db to judge.
 */
export function searchModeOf(
  capabilities: Pick<AgentCapabilitiesDto, 'harness' | 'judge' | 'webSearch'>,
  kind: AccountKind,
  /** The project's Web trust switch: Codex's search runs unjudged at OpenAI, so only this switch allows it. */
  webSwitch: boolean,
): ResearchSearchMode {
  if (capabilities.harness === Provider.Codex)
    return capabilities.webSearch && webSwitch
      ? ResearchSearchMode.CodexLive
      : ResearchSearchMode.None;
  if (capabilities.judge !== JudgeKind.Native) return ResearchSearchMode.None;
  return capabilities.webSearch && kind !== AccountKind.Bedrock
    ? ResearchSearchMode.Web
    : ResearchSearchMode.FetchOnly;
}
