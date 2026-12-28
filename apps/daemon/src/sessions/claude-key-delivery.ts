import type { Options } from '@anthropic-ai/claude-agent-sdk';

/** Stands in the process env for a Bedrock key sent over stdin: without it Claude Code would use the Mac's own AWS login. */
export const BEDROCK_KEY_PLACEHOLDER = '10db-key-not-delivered';

/**
 * The variables that hold an account's key, each with what stays in the process env in its place. The
 * Anthropic key leaves nothing: the account check refuses a session that reports no key. It can't see a
 * missing Bedrock key, so an invalid one stays and Amazon refuses it.
 */
const KEYS = [
  { name: 'ANTHROPIC_API_KEY', standIn: undefined },
  { name: 'AWS_BEARER_TOKEN_BEDROCK', standIn: BEDROCK_KEY_PLACEHOLDER },
] as const;

/** Query options whose settings can't take the key. The message holds no value. */
class ClaudeKeyDeliveryError extends Error {
  override readonly name = 'ClaudeKeyDeliveryError';
}

/** Query options with the account's key moved from the process env to the settings sent over stdin. */
export function keyOffProcessEnv(options: Options): Options {
  const moved: Record<string, string> = {};
  const standIns: Record<string, string> = {};
  for (const { name, standIn } of KEYS) {
    const value = options.env?.[name];
    if (value === undefined) continue;
    moved[name] = value;
    if (standIn !== undefined) standIns[name] = standIn;
  }
  if (Object.keys(moved).length === 0) return options;
  const env = {
    ...Object.fromEntries(Object.entries(options.env ?? {}).filter(([name]) => !(name in moved))),
    ...standIns,
  };
  const { settings } = options;
  if (typeof settings === 'string')
    throw new ClaudeKeyDeliveryError("a settings file can't take the account's key");
  return {
    ...options,
    env,
    // Last, so nothing in the settings overrides the key.
    settings: { ...settings, env: { ...settings?.env, ...moved } },
    // The SDK's other way puts the settings on the command line, which any local account can read.
    settingsDelivery: 'initialize',
  };
}
