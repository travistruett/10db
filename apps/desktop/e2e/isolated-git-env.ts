/**
 * The environment an e2e file runs git in. No `GIT_*` variable is inherited (git exports `GIT_DIR` and
 * more to hooks, which would aim a command at another repository), and the builder's system and global
 * config (signing, hooksPath) stay out of the test repositories.
 */
export const gitEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};
