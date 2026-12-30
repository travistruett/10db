import {
  AccountKind,
  ImageFormat,
  isMetered,
  JudgeKind,
  ModelSwitch,
  Provider,
  SteerMode,
  type AgentCapabilitiesDto,
  type SupportedAccountKind,
} from '@10db/contracts';
import { autoModeRuns } from '../trust';

/** What an agent can do on an account (sessions spec §5.3). */
export type AgentCapabilities = AgentCapabilitiesDto;

const IMAGES = [ImageFormat.Png, ImageFormat.Jpeg, ImageFormat.Webp];

/**
 * Claude Code: auto mode judges a call where it runs on the kind and the model; elsewhere (a Codex-harness account,
 * an older or unreadable model) 10db's judge does (trust line §4, §10). Whether it is ready is the session's
 * to read as it starts: a session on 10db's judge without a key starts on the rules.
 */
export function claudeCapabilities(
  kind: SupportedAccountKind,
  model: string | null,
): AgentCapabilities {
  return {
    harness: Provider.Claude,
    label: 'Claude Code',
    steer: SteerMode.Inject,
    receipts: true,
    readBack: false,
    images: [...IMAGES],
    slashCommands: true,
    plan: true,
    reasoning: true,
    subagents: true,
    backgroundTasks: true,
    // Claude Code has no WebSearch on Bedrock (code.claude.com/docs/en/amazon-bedrock); WebFetch still works.
    webSearch: kind !== AccountKind.Bedrock,
    webFetch: true,
    modelSwitch: ModelSwitch.NextTurn,
    raisesContextWindow: true,
    takeover: true,
    costUsd: isMetered(kind),
    judge: autoModeRuns(kind, model) ? JudgeKind.Native : JudgeKind.Tendb,
  };
}

/**
 * Codex through app-server: 10db's judge judges its calls through the guard hook, with approvals closed
 * (decision `2026-11-12-codex-is-judged-by-10dbs-judge.md`). Codex can do the same on every kind it runs on.
 */
export const codexCapabilities: (kind: SupportedAccountKind) => AgentCapabilities = () => ({
  harness: Provider.Codex,
  label: 'Codex',
  steer: SteerMode.Inject,
  receipts: true,
  readBack: true,
  images: [...IMAGES],
  slashCommands: true,
  plan: true,
  reasoning: true,
  subagents: false,
  // A command item with a processId that is still in progress when its turn ends is a background task, until its item completes.
  backgroundTasks: true,
  // Codex's web tool is shape-checked and judged by 10db's judge through the hook; a search Codex runs itself, outside the hook, is not.
  webSearch: true,
  webFetch: true,
  modelSwitch: ModelSwitch.NextTurn,
  raisesContextWindow: false,
  takeover: true,
  costUsd: false,
  judge: JudgeKind.Tendb,
});

const CAPABILITIES_BY_ADAPTER: Readonly<
  Record<Provider, (kind: SupportedAccountKind, model: string | null) => AgentCapabilities>
> = {
  [Provider.Claude]: claudeCapabilities,
  [Provider.Codex]: (kind) => codexCapabilities(kind),
};

/** The capabilities of the harness the account runs: for a stand-in, such as the fake, that is both. */
export function capabilitiesOf(
  account: { readonly kind: SupportedAccountKind; readonly harness: Provider },
  model: string | null,
): AgentCapabilities {
  return CAPABILITIES_BY_ADAPTER[account.harness](account.kind, model);
}

/** Whether the agent reaches the web at all: it searches, or at least fetches a page it is given. */
export function webReach(capabilities: Pick<AgentCapabilities, 'webSearch' | 'webFetch'>): boolean {
  return capabilities.webSearch || capabilities.webFetch;
}
