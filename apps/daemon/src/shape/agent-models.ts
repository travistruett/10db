import { AccountKind, type Provider, type SupportedAccountKind } from '@10db/contracts';
import { capabilitiesOf } from '../sessions';
import { SHAPE_AGENT_MODELS } from './confinement';

/**
 * The models a Plan session may name on an agent it launches. Claude Code's Agent tool takes its own
 * aliases, which resolve to the current models on a subscription or an API key. On Bedrock they
 * resolve to older models than the account lists, and Codex has no Agent tool, so an agent there runs on
 * the session's model.
 */
export function shapeAgentModels(kind: SupportedAccountKind, harness: Provider): readonly string[] {
  if (!capabilitiesOf({ kind, harness }, null).subagents) return [];
  switch (kind) {
    case AccountKind.ClaudeSubscription:
    case AccountKind.AnthropicApiKey:
      return SHAPE_AGENT_MODELS;
    case AccountKind.Bedrock:
    case AccountKind.CodexSignin:
    case AccountKind.OpenRouter:
      return [];
  }
}
