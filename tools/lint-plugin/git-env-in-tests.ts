import { defineRule, type ESTree } from 'vite-plus/lint/plugins';

const RUNNERS = new Set(['execFile', 'execFileSync', 'spawn', 'spawnSync', 'run']);

/** Whether an `env` property appears anywhere inside a node. */
function hasEnv(node: unknown): boolean {
  if (typeof node !== 'object' || node === null) return false;
  if (Array.isArray(node)) return node.some(hasEnv);
  const { type, key, ...rest } = node as { type?: string; key?: ESTree.Node; parent?: unknown };
  if (type === 'Property' && key?.type === 'Identifier' && key.name === 'env') return true;
  return Object.entries(rest).some(([name, child]) => name !== 'parent' && hasEnv(child));
}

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
          !hasEnv(node.arguments)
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
