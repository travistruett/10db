/**
 * The variable an OpenRouter key has in a launch's env. A Codex process 10db starts doesn't get it (the key goes in
 * the thread config, `sessions/codex-key-delivery.ts`); a takeover's terminal does, and is told to read it.
 */
export const OPENROUTER_KEY_VAR = 'OPENROUTER_API_KEY';
