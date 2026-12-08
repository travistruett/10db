import { defineRule, type ESTree } from 'vite-plus/lint/plugins';

const MESSAGE =
  'Use `outboundFetch` from the outbound module, or a `fetch` the caller passes in: the global one offers HTTP/2.';

const isFetch = (node: ESTree.Node | null | undefined): node is ESTree.Node =>
  node?.type === 'Identifier' && node.name === 'fetch';

// The daemon's outbound calls go through `outboundFetch`, which never offers HTTP/2
// (apps/daemon/src/outbound/AGENTS.md). `typeof fetch` as a type is fine, which is why this is not the
// native no-restricted-globals: that rule reports a type query too.
export default defineRule({
  create(context) {
    const report = (node: ESTree.Node) => {
      context.report({ node, message: MESSAGE });
    };
    return {
      CallExpression(node) {
        if (isFetch(node.callee)) report(node);
      },
      MemberExpression(node) {
        const { object, property } = node;
        if (object.type === 'Identifier' && object.name === 'globalThis' && isFetch(property))
          report(node);
      },
      LogicalExpression(node) {
        if (isFetch(node.right)) report(node.right);
      },
      AssignmentPattern(node) {
        if (isFetch(node.right)) report(node.right);
      },
      VariableDeclarator(node) {
        if (isFetch(node.init)) report(node.init);
      },
      Property(node) {
        if (isFetch(node.value)) report(node.value);
      },
    };
  },
});
