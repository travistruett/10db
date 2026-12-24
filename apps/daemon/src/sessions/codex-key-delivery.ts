import { OPENROUTER_KEY_VAR } from '../environment';
import { looksSecret } from '../sandbox';

/** The thread config that gives Codex the account's key; empty for an account with none. */
export function codexKeyConfig(env: Readonly<Record<string, string>>): Record<string, unknown> {
  const key = env[OPENROUTER_KEY_VAR];
  if (key === undefined) return {};
  return {
    model_providers: {
      openrouter: { http_headers: { Authorization: `Bearer ${key}` } },
    },
  };
}

/** The env a Codex process starts with: no account key, and no secret-looking name unless `keepLogin`. */
export function codexProcessEnv(
  env: Readonly<Record<string, string>>,
  opts: { readonly keepLogin: boolean },
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([name]) => name !== OPENROUTER_KEY_VAR && (opts.keepLogin || !looksSecret(name)),
    ),
  );
}

/** `text` with each of `secrets` replaced by `[hidden]`: Codex quotes a config value it refuses. */
export function hideSecrets(text: string, secrets: readonly string[]): string {
  let hidden = text;
  // An empty secret would match between every two characters.
  for (const secret of secrets) if (secret !== '') hidden = hidden.replaceAll(secret, '[hidden]');
  return hidden;
}
