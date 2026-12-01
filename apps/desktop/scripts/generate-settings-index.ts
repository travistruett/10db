import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { extractSettingsEntries, type RawSettingsEntry } from './settings-index-extract';

// Writes src/views/settings/generated/settings-index.ts: every setting Settings search can find, read from the
// components each section draws. Run it with `pnpm --filter @10db/desktop generate:settings-index`.
const settingsDir = resolve(import.meta.dirname, '../src/views/settings');
const outFile = resolve(settingsDir, 'generated/settings-index.ts');

function parse(path: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}

/** The file a relative import names, when it is one of Settings' own. */
function resolveImport(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(from), specifier);
  for (const candidate of [`${base}.tsx`, `${base}.ts`, resolve(base, 'index.tsx')])
    if (candidate.startsWith(`${settingsDir}/`) && existsSync(candidate)) return candidate;
  return null;
}

function importsOf(file: ts.SourceFile): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const s of file.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const clause = s.importClause;
    if (!clause) continue;
    const target = resolveImport(file.fileName, s.moduleSpecifier.text);
    if (target === null) continue;
    if (clause.name) names.set(clause.name.text, target);
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings))
      for (const e of clause.namedBindings.elements) names.set(e.name.text, target);
  }
  return names;
}

/** The files a `SectionBody` arm draws, by section key: the components it names and what they import. */
function filesBySection(): ReadonlyMap<string, ReadonlySet<string>> {
  const bodyPath = resolve(settingsDir, 'section-body.tsx');
  const body = parse(bodyPath);
  const imports = importsOf(body);
  const roots = new Map<string, Set<string>>();
  const visit = (node: ts.Node): void => {
    if (ts.isCaseBlock(node)) {
      let pending: string[] = [];
      for (const clause of node.clauses) {
        if (!ts.isCaseClause(clause)) continue;
        const key = ts.isPropertyAccessExpression(clause.expression)
          ? clause.expression.name.text
          : null;
        if (key !== null) pending.push(key);
        if (clause.statements.length === 0) continue;
        const files = new Set<string>();
        const tags = (n: ts.Node): void => {
          if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
            const file = imports.get(n.tagName.getText(body));
            if (file) files.add(file);
          }
          ts.forEachChild(n, tags);
        };
        clause.statements.forEach(tags);
        for (const k of pending) roots.set(k, files);
        pending = [];
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(body);

  const result = new Map<string, Set<string>>();
  for (const [key, start] of roots) {
    const seen = new Set<string>();
    const queue = [...start];
    for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
      if (seen.has(file)) continue;
      seen.add(file);
      queue.push(...importsOf(parse(file)).values());
    }
    result.set(key, seen);
  }
  return result;
}

/** The section keys' values, from `SettingsSectionKey` in sections.ts. */
function sectionKeys(): ReadonlyMap<string, string> {
  const file = parse(resolve(settingsDir, 'sections.ts'));
  const keys = new Map<string, string>();
  const visit = (n: ts.Node): void => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.name.text === 'SettingsSectionKey'
    ) {
      let init = n.initializer;
      if (init && ts.isAsExpression(init)) init = init.expression;
      if (init && ts.isObjectLiteralExpression(init))
        for (const p of init.properties)
          if (
            ts.isPropertyAssignment(p) &&
            ts.isIdentifier(p.name) &&
            ts.isStringLiteral(p.initializer)
          )
            keys.set(p.name.text, p.initializer.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  return keys;
}

interface Placed extends RawSettingsEntry {
  readonly section: string;
}

export function buildIndex(): { readonly entries: readonly Placed[]; readonly computed: number } {
  const keys = sectionKeys();
  const entries: Placed[] = [];
  let computed = 0;
  const counted = new Set<string>();
  for (const [key, files] of filesBySection()) {
    const section = keys.get(key);
    if (section === undefined) continue;
    const seen = new Set<string>();
    for (const file of [...files].filter((f) => f.endsWith('.tsx')).sort()) {
      const found = extractSettingsEntries(readFileSync(file, 'utf8'), file);
      if (!counted.has(file)) computed += found.computed;
      counted.add(file);
      for (const e of found.entries) {
        const id = `${e.kind}:${e.label}:${e.focus ?? ''}`;
        if (seen.has(id)) continue;
        seen.add(id);
        entries.push({ section, ...e });
      }
    }
  }
  entries.sort(
    (a, b) =>
      a.section.localeCompare(b.section) ||
      a.kind.localeCompare(b.kind) ||
      a.label.localeCompare(b.label),
  );
  return { entries, computed };
}

function render(entries: readonly Placed[]): string {
  const lines = entries.map((e) => `  ${JSON.stringify(e)},`);
  return [
    '// Generated by apps/desktop/scripts/generate-settings-index.ts. Do not edit by hand;',
    '// run `pnpm --filter @10db/desktop generate:settings-index`.',
    "import type { SettingsIndexEntry } from '../settings-search';",
    '',
    'export const SETTINGS_INDEX: readonly SettingsIndexEntry[] = [',
    ...lines,
    '];',
    '',
  ].join('\n');
}

const { entries, computed } = buildIndex();
writeFileSync(outFile, render(entries));
console.log(
  `Wrote ${String(entries.length)} settings (${String(computed)} with a label read at run time and no searchTerms)`,
);
