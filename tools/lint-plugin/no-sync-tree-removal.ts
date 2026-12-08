import { defineRule } from 'vite-plus/lint/plugins';

const MESSAGE =
  'Remove a tree with `rm` from node:fs/promises, a lane temp dir with `removeLaneTempDirAsync`: the main thread waits on the synchronous removal, and a tree a lane, a build or the builder can fill takes longer than the watchdog allows. For a tree only 10db fills, or before the watchdog starts, disable this line and say which.';

// The daemon's watchdog ends a daemon whose main thread is quiet too long
// (apps/daemon/src/watchdog/AGENTS.md), and the main thread waits on `rmSync` and `removeLaneTempDir`
// for as long as the tree takes.
export default defineRule({
  create(context) {
    return {
      CallExpression(node) {
        if (node.callee.type !== 'Identifier') return;
        const recursive =
          node.callee.name === 'rmSync' &&
          node.arguments.some(
            (arg) =>
              arg.type === 'ObjectExpression' &&
              arg.properties.some(
                (p) =>
                  p.type === 'Property' &&
                  p.key.type === 'Identifier' &&
                  p.key.name === 'recursive',
              ),
          );
        if (recursive || node.callee.name === 'removeLaneTempDir')
          context.report({ node, message: MESSAGE });
      },
    };
  },
});
