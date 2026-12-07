import {
  AccountKind,
  JudgeKind,
  ResearchSearchMode,
  type AgentCapabilitiesDto,
} from '@10db/contracts';
import { HARNESS_TRAITS } from '../environment';

/**
 * The web a run has on an account. Claude's WebSearch and WebFetch are judged by auto mode, so without it a
 * run has none; Bedrock has WebFetch only (Claude Code has no WebSearch there); a provider's own search (Codex's, at
 * OpenAI) has no call for 10db to judge.
 */
export function searchModeOf(
  capabilities: Pick<AgentCapabilitiesDto, 'harness' | 'judge' | 'webSearch'>,
  kind: AccountKind,
  /** The project's Web trust switch: Codex's search runs unjudged at OpenAI, so only this switch allows it. */
  webSwitch: boolean,
): ResearchSearchMode {
  if (HARNESS_TRAITS[capabilities.harness].providerSideSearch)
    return capabilities.webSearch && webSwitch
      ? ResearchSearchMode.CodexLive
      : ResearchSearchMode.None;
  if (capabilities.judge !== JudgeKind.Native) return ResearchSearchMode.None;
  return capabilities.webSearch && kind !== AccountKind.Bedrock
    ? ResearchSearchMode.Web
    : ResearchSearchMode.FetchOnly;
}
