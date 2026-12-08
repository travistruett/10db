import { defineRule, type ESTree } from 'vite-plus/lint/plugins';
import {
  API_LIST_ROUTE_SERVICES,
  FULL_LIST_READERS,
  IMPORTS_BEFORE_THE_RULE,
} from './narrow-db-reads-table.ts';

const WHOLE_MODULE =
  'Import the narrow queries from @10db/db by name: a namespace import or `export *` reaches the readers that build a whole DTO for every row; see packages/db/src/store.';

/** The readers a file may import: all of them for tests and the list routes, else its grandfathered few. */
function allowedReaders(filename: string): readonly string[] {
  const path = filename.slice(filename.indexOf('apps/daemon/src/'));
  const inModule = /^apps\/daemon\/src\/[^/]+\/.+/.test(path);
  if ((inModule && path.endsWith('.test.ts')) || path === API_LIST_ROUTE_SERVICES)
    return Object.keys(FULL_LIST_READERS);
  return IMPORTS_BEFORE_THE_RULE[path] ?? [];
}

// Engine code reads narrow queries, never the readers that build a whole DTO per row.
export default defineRule({
  create(context) {
    const allowed = allowedReaders(context.filename);
    const check = (node: ESTree.ImportDeclaration | ESTree.ExportNamedDeclaration) => {
      if (node.source?.value !== '@10db/db') return;
      for (const specifier of node.specifiers) {
        const name = 'imported' in specifier ? specifier.imported : specifier.local;
        const reader = 'name' in name ? name.name : name.value;
        const message = FULL_LIST_READERS[reader];
        if (message !== undefined && !allowed.includes(reader))
          context.report({ node: specifier, message });
      }
    };
    // A namespace import or `export *` reaches every reader, so only a file that may import them all passes.
    const mayImportAll = Object.keys(FULL_LIST_READERS).every((reader) => allowed.includes(reader));
    const wholeModule = (node: ESTree.ImportDeclaration | ESTree.ExportAllDeclaration) => {
      if (node.source.value === '@10db/db' && !mayImportAll)
        context.report({ node, message: WHOLE_MODULE });
    };
    return {
      ImportDeclaration(node) {
        check(node);
        if (node.specifiers.some((s) => s.type === 'ImportNamespaceSpecifier')) wholeModule(node);
      },
      ExportNamedDeclaration: check,
      ExportAllDeclaration: wholeModule,
    };
  },
});
