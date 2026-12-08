import { defineRule } from 'vite-plus/lint/plugins';
import { hasPropertyNamed } from './has-property-named.ts';

const RUNNERS = new Set(['execFile', 'execFileSync', 'spawn', 'spawnSync', 'run']);

// Test code names the environment of every git it runs: an inherited GIT_DIR (git exports it to hooks)
// would aim the command at another repository. See tests/git-isolation.setup.ts.
export default defineRule({
  create(context) {
    return {
      CallExpression(node) {
        const [first] = node.arguments;
        if (
          node.callee.type === 'Identifier' &&
          RUNNERS.has(node.callee.name) &&
          first?.type === 'Literal' &&
          first.value === 'git' &&
          !hasPropertyNamed(node.arguments, 'env')
        ) {
          context.report({
            node,
            message: 'Pass an isolated `env` to git in test code (isolatedGitEnv and the like).',
          });
        }
      },
    };
  },
});
