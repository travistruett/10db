import { defineRule, type ESTree } from 'vite-plus/lint/plugins';

/** One part of the repository and what a branch on a harness there is told to do instead. */
interface Area {
  /** A path fragment: the first area whose fragment the file's path holds applies. */
  under: string;
  advice: string;
  /** Whether the strings 'claude' and 'codex' count as naming a harness here, outside tests. */
  literals: boolean;
  /** Set where the Codex sign-in account kind must not be branched on; its advice. */
  signinAdvice?: string;
}
interface Options {
  areas: Area[];
  fallbackAdvice: string;
}

const COMPARISONS = new Set(['==', '!=', '===', '!==']);
const HARNESS_NAME = /^(claude|codex)$/;

/** Whether a node names a harness: a `Provider.X` member or the string of one. */
function namesHarness(node: ESTree.Node | null | undefined, literals: boolean): boolean {
  if (node?.type === 'MemberExpression') {
    return node.object.type === 'Identifier' && node.object.name === 'Provider';
  }
  return (
    literals &&
    node?.type === 'Literal' &&
    typeof node.value === 'string' &&
    HARNESS_NAME.test(node.value)
  );
}

/** Whether a node names the Codex sign-in account kind. */
function namesCodexSignin(node: ESTree.Node | null | undefined): boolean {
  if (node?.type === 'Literal') return node.value === 'codex_signin';
  return (
    node?.type === 'MemberExpression' &&
    node.object.type === 'Identifier' &&
    node.object.name === 'AccountKind' &&
    node.property.type === 'Identifier' &&
    node.property.name === 'CodexSignin'
  );
}

// A branch on a harness is one a new harness silently takes the wrong side of: read the traits table or
// switch exhaustively over `Provider`.
export default defineRule({
  meta: {
    schema: [{ type: 'object', required: ['areas', 'fallbackAdvice'] }],
  },
  create(context) {
    // The options are a validated boundary: Oxlint checks them against `meta.schema` before the rule runs,
    // and its type for them is plain JSON.
    const options = context.options[0] as unknown as Options;
    const area = options.areas.find((a) => context.filename.includes(a.under));
    const literals = area?.literals === true && !/\.test\.tsx?$/.test(context.filename);
    const advice = area?.advice ?? options.fallbackAdvice;
    const check = (node: ESTree.Node | null | undefined) => {
      if (node == null) return;
      if (namesHarness(node, literals)) context.report({ node, message: advice });
      else if (area?.signinAdvice !== undefined && namesCodexSignin(node))
        context.report({ node, message: area.signinAdvice });
    };
    return {
      BinaryExpression(node) {
        if (!COMPARISONS.has(node.operator)) return;
        check(node.left);
        check(node.right);
      },
      // `case Provider.X` is the exhaustive switch the advice asks for; a string case is a branch on a name.
      SwitchCase(node) {
        if (node.test?.type === 'Literal') check(node.test);
      },
      CallExpression(node) {
        const { callee } = node;
        if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') {
          if (callee.property.name === 'includes') node.arguments.forEach(check);
        }
      },
    };
  },
});
