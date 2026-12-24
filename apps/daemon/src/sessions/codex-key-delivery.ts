import { AccountKind, type SupportedAccountKind } from '@10db/contracts';
import { OPENROUTER_KEY_VAR } from '../environment';
import { looksSecret } from '../sandbox';

type Env = Readonly<Record<string, string>>;

/**
 * The account's key in its launch env; undefined for a kind that has none. The kind decides, not the variable:
 * another account's env can hold the builder's own OpenRouter key, which 10db neither sends nor removes.
 */
export function codexAccountKey(kind: SupportedAccountKind, env: Env): string | undefined {
  return kind === AccountKind.OpenRouter ? env[OPENROUTER_KEY_VAR] : undefined;
}

/** The thread config that gives Codex the account's key; empty for an account with none. */
export function codexKeyConfig(kind: SupportedAccountKind, env: Env): Record<string, unknown> {
  const key = codexAccountKey(kind, env);
  if (key === undefined) return {};
  return {
    model_providers: {
      openrouter: { http_headers: { Authorization: `Bearer ${key}` } },
    },
  };
}

/** The env a Codex process starts with: no account key, and no secret-looking name unless `keepLogin`. */
export function codexProcessEnv(
  kind: SupportedAccountKind,
  env: Env,
  opts: { readonly keepLogin: boolean },
): Record<string, string> {
  const hasKey = codexAccountKey(kind, env) !== undefined;
  return Object.fromEntries(
    Object.entries(env).filter(
      ([name]) =>
        !(hasKey && name === OPENROUTER_KEY_VAR) && (opts.keepLogin || !looksSecret(name)),
    ),
  );
}
