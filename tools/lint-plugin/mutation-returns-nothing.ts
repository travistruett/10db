import { defineRule, type ESTree } from 'vite-plus/lint/plugins';

const MESSAGE =
  "A mutation's onSuccess/onSettled returns nothing: TanStack Query waits on a returned promise, so a refetch would hold its spinner. Start refetches with `void`.";

/** `() => void refetch()` returns nothing: the operator drops the promise. */
function isVoidOperator(body: ESTree.Node | null): boolean {
  return body?.type === 'UnaryExpression' && body.operator === 'void';
}

/** Whether a block returns a value from its own body (not from a nested function). */
function returnsValue(body: ESTree.Node | null): boolean {
  return (
    body?.type === 'BlockStatement' &&
    body.body.some((s) => s.type === 'ReturnStatement' && s.argument != null)
  );
}

// A saved answer or setting settles when the daemon accepts it, not when the lists it changed are read
// again (apps/desktop/AGENTS.md).
export default defineRule({
  create(context) {
    return {
      Property(node) {
        const { key, value } = node;
        if (key.type !== 'Identifier' || !/^on(Success|Settled)$/.test(key.name)) return;
        if (value.type !== 'ArrowFunctionExpression' && value.type !== 'FunctionExpression') return;
        const bad =
          (value.type === 'ArrowFunctionExpression' &&
            value.expression &&
            !isVoidOperator(value.body)) ||
          value.async ||
          returnsValue(value.body);
        if (bad) context.report({ node: value, message: MESSAGE });
      },
    };
  },
});
