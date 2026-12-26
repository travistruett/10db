import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import {
  extractSettingsEntries,
  stringConstants,
  tableRows,
  type ImportedSources,
  type RawSettingsEntry,
  type TableRow,
} from './settings-index-extract';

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

function importsOf(
  file: ts.SourceFile,
  resolveFrom: (from: string, specifier: string) => string | null = resolveImport,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const s of file.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const clause = s.importClause;
    if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
    const target = resolveFrom(file.fileName, s.moduleSpecifier.text);
    if (target === null) continue;
    if (clause.name) names.set(clause.name.text, target);
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings))
      for (const e of clause.namedBindings.elements)
        if (!e.isTypeOnly) names.set(e.name.text, target);
  }
  return names;
}

const contractsSrc = resolve(import.meta.dirname, '../../../packages/contracts/src');

function sourceFiles(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sourceFiles(resolve(dir, e.name))
      : e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')
        ? [resolve(dir, e.name)]
        : [],
  );
}

let contractConstants: ReadonlyMap<string, string> | null = null;
/** The string constants `@10db/contracts` exports, by name. */
function contractsConstants(): ReadonlyMap<string, string> {
  contractConstants ??= new Map(
    sourceFiles(contractsSrc).flatMap((f) => [...stringConstants(parse(f))]),
  );
  return contractConstants;
}

/** Any relative import's file, in Settings or beside it. */
function resolveAnyImport(from: string, specifier: string): string | null {
  const base = resolve(dirname(from), specifier);
  for (const candidate of [
    `${base}.tsx`,
    `${base}.ts`,
    resolve(base, 'index.tsx'),
    resolve(base, 'index.ts'),
  ])
    if (existsSync(candidate)) return candidate;
  return null;
}

/** The string constants and tables of settings a file imports, to read the labels it names. */
function importedSources(file: ts.SourceFile): ImportedSources {
  const constants = new Map<string, string>();
  const tables = new Map<string, readonly TableRow[]>();
  for (const s of file.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const clause = s.importClause;
    if (
      !clause ||
      clause.phaseModifier === ts.SyntaxKind.TypeKeyword ||
      !clause.namedBindings ||
      !ts.isNamedImports(clause.namedBindings)
    )
      continue;
    const specifier = s.moduleSpecifier.text;
    const target = specifier.startsWith('.') ? resolveAnyImport(file.fileName, specifier) : null;
    const source = target === null ? null : parse(target);
    const inTarget = source === null ? null : stringConstants(source);
    for (const e of clause.namedBindings.elements) {
      if (e.isTypeOnly) continue;
      const imported = (e.propertyName ?? e.name).text;
      const value =
        specifier === '@10db/contracts'
          ? contractsConstants().get(imported)
          : inTarget?.get(imported);
      if (value !== undefined) constants.set(e.name.text, value);
      const rows = source === null ? [] : tableRows(source, imported);
      if (rows.length > 0) tables.set(e.name.text, rows);
    }
  }
  return { constants, tables };
}

/** The files a `SectionBody` arm draws, by section key: the components it names and what they import. */
function filesBySection(): ReadonlyMap<string, ReadonlySet<string>> {
  const bodyPath = resolve(settingsDir, 'section-body.tsx');
  const body = parse(bodyPath);
  // A section's page can live beside the thing it is about (This Device, in served/); what a page draws from outside
  // Settings is shared parts, which name no setting of their own.
  const imports = importsOf(body, (from, specifier) =>
    specifier.startsWith('.') ? resolveAnyImport(from, specifier) : null,
  );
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
  const bySection = filesBySection();
  // A refactor of `SectionBody` that stops the walk finding a section's components must not leave a hollow index.
  for (const [name, section] of keys)
    if ((bySection.get(name)?.size ?? 0) === 0)
      throw new Error(
        `No components found for the settings section "${section}" in section-body.tsx`,
      );
  const entries: Placed[] = [];
  let computed = 0;
  const counted = new Set<string>();
  for (const [key, files] of bySection) {
    const section = keys.get(key);
    if (section === undefined) continue;
    // One result per name in a section: a name drawn twice keeps the first's line and focus.
    const byLabel = new Map<string, Placed>();
    for (const file of [...files].filter((f) => f.endsWith('.tsx')).sort()) {
      const found = extractSettingsEntries(
        readFileSync(file, 'utf8'),
        file,
        importedSources(parse(file)),
      );
      if (!counted.has(file)) computed += found.computed;
      counted.add(file);
      for (const e of found.entries) {
        const have = byLabel.get(e.label.toLowerCase());
        byLabel.set(e.label.toLowerCase(), have ? { ...e, ...have } : { section, ...e });
      }
    }
    entries.push(...byLabel.values());
  }
  if (entries.length === 0) throw new Error('The settings index came out empty');
  entries.sort(
    (a, b) =>
      a.section.localeCompare(b.section, 'en') ||
      a.kind.localeCompare(b.kind, 'en') ||
      a.label.localeCompare(b.label, 'en'),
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
