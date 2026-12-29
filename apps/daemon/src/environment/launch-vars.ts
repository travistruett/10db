/**
 * The variable an OpenRouter key has in a launch's env. A Codex process 10db starts doesn't get it (the key goes in
 * the thread config, `sessions/codex-key-delivery.ts`); a takeover's terminal does, and is told to read it.
 */
export const OPENROUTER_KEY_VAR = 'OPENROUTER_API_KEY';

/** The login shell's variables that name the folders of the builder's own Claude Code and Codex sign-ins. */
export const SIGN_IN_FOLDER_VARS = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'] as const;
