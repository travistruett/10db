import ts from 'typescript';

/** One searchable thing found in a Settings component's JSX. */
export interface RawSettingsEntry {
  readonly kind: 'row' | 'card' | 'integration';
  readonly label: string;
  readonly description?: string;
  /** Extra words from a `searchTerms` prop on an element whose label is literal. */
  readonly terms?: string;
  /** The `?focus=` name the element answers to, when it has one. */
  readonly focus?: string;
}

/** A name and one line, as a table of settings spells them in an object literal. */
export interface TableRow {
  readonly label: string;
  readonly description?: string;
}

/** What a file's imports bring: string constants by name, and the rows of a table by name. */
export interface ImportedSources {
  readonly constants: ReadonlyMap<string, string>;
  /** The rows of a table defined elsewhere, by the name the file imports it as. */
  readonly tables: ReadonlyMap<string, readonly TableRow[]>;
}

export interface Extraction {
  readonly entries: readonly RawSettingsEntry[];
  /** Elements whose label is not a literal and which carry no `searchTerms` to stand in for it. */
  readonly computed: number;
}

/** Each searched element, the prop that names it and the prop that describes it. */
const ELEMENTS: Readonly<
  Record<string, { kind: RawSettingsEntry['kind']; label: string; description: string | null }>
> = {
  SettingRow: { kind: 'row', label: 'label', description: 'description' },
  SettingsCard: { kind: 'card', label: 'title', description: 'description' },
  SettingsCardHeading: { kind: 'card', label: 'title', description: 'description' },
  SectionHeading: { kind: 'card', label: 'title', description: 'line' },
  // Local wrappers that draw a titled card.
  ItemSwitches: { kind: 'card', label: 'title', description: 'description' },
  CardGroup: { kind: 'card', label: 'title', description: 'description' },
  IntegrationCard: { kind: 'integration', label: 'name', description: null },
  ServiceBlock: { kind: 'integration', label: 'name', description: null },
};

/** A file's top-level `const NAME = 'text'` declarations, which a prop may name instead of spelling out. */
export function stringConstants(
  file: ts.SourceFile,
  exportedOnly = false,
): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if (exportedOnly && !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
      continue;
    for (const d of statement.declarationList.declarations)
      if (ts.isIdentifier(d.name) && d.initializer && ts.isStringLiteralLike(d.initializer))
        found.set(d.name.text, d.initializer.text);
  }
  return found;
}

/**
 * The object literals with a string-literal `label` that make up a top-level `const` (and the top-level constants of
 * the file it names, as a table built from another is), each with its `description` when it has one.
 */
export function tableRows(file: ts.SourceFile, name: string): readonly TableRow[] {
  const declarations = new Map<string, ts.Expression>();
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const d of statement.declarationList.declarations)
      if (ts.isIdentifier(d.name) && d.initializer) declarations.set(d.name.text, d.initializer);
  }
  const rows: TableRow[] = [];
  const seen = new Set<string>();
  const read = (constant: string): void => {
    const start = declarations.get(constant);
    if (start === undefined || seen.has(constant)) return;
    seen.add(constant);
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node)) read(node.text);
      if (ts.isObjectLiteralExpression(node)) {
        const text = (property: string): string | null => {
          for (const p of node.properties)
            if (
              ts.isPropertyAssignment(p) &&
              ts.isIdentifier(p.name) &&
              p.name.text === property &&
              ts.isStringLiteralLike(p.initializer)
            )
              return p.initializer.text;
          return null;
        };
        const label = text('label');
        const description = text('description');
        if (label !== null) rows.push({ label, ...(description === null ? {} : { description }) });
      }
      ts.forEachChild(node, visit);
    };
    visit(start);
  };
  read(name);
  return rows;
}

function stringList(expression: ts.Expression): readonly string[] | null {
  if (!ts.isArrayLiteralExpression(expression)) return null;
  const items: string[] = [];
  for (const e of expression.elements) if (ts.isStringLiteralLike(e)) items.push(e.text);
  return items;
}

/** A prop's text when it is a string literal, a braced one, or a name bound to one. */
function literal(
  initializer: ts.JsxAttributeValue | undefined,
  constants: ReadonlyMap<string, string>,
): string | null {
  if (initializer === undefined) return null;
  if (ts.isStringLiteral(initializer)) return initializer.text;
  if (ts.isJsxExpression(initializer) && initializer.expression) {
    const e = initializer.expression;
    if (ts.isStringLiteralLike(e)) return e.text;
    if (ts.isIdentifier(e)) return constants.get(e.text) ?? null;
  }
  return null;
}

/** A `searchTerms` array literal's strings. */
function terms(initializer: ts.JsxAttributeValue | undefined): readonly string[] | null {
  if (initializer === undefined || !ts.isJsxExpression(initializer) || !initializer.expression)
    return null;
  return stringList(initializer.expression);
}

function attributes(
  node: ts.JsxOpeningLikeElement,
): ReadonlyMap<string, ts.JsxAttributeValue | undefined> {
  const found = new Map<string, ts.JsxAttributeValue | undefined>();
  for (const a of node.attributes.properties)
    if (ts.isJsxAttribute(a) && ts.isIdentifier(a.name)) found.set(a.name.text, a.initializer);
  return found;
}

/** The table a `label={row.label}` reads, when `row` is the parameter of a `.map` over a named table. */
function mappedTable(node: ts.Node, label: ts.JsxAttributeValue | undefined): string | null {
  if (label === undefined || !ts.isJsxExpression(label) || !label.expression) return null;
  const read = label.expression;
  if (!ts.isPropertyAccessExpression(read) || !ts.isIdentifier(read.expression)) return null;
  const param = read.expression.text;
  for (let n: ts.Node = node.parent; !ts.isSourceFile(n); n = n.parent) {
    if (
      (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) &&
      n.parameters[0] &&
      ts.isIdentifier(n.parameters[0].name) &&
      n.parameters[0].name.text === param &&
      ts.isCallExpression(n.parent) &&
      ts.isPropertyAccessExpression(n.parent.expression) &&
      n.parent.expression.name.text === 'map' &&
      ts.isIdentifier(n.parent.expression.expression)
    )
      return n.parent.expression.expression.text;
  }
  return null;
}

/**
 * The settings, cards and integration cards a source file draws, in order. A label is read when it is a string
 * literal, a name bound to one here or in an import, or `row.label` of a `.map` over a table whose rows spell
 * their labels out; otherwise `searchTerms` names it, and without one the element is counted as computed.
 */
export function extractSettingsEntries(
  source: string,
  fileName: string,
  imported: ImportedSources = { constants: new Map(), tables: new Map() },
): Extraction {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const constants = new Map([...imported.constants, ...stringConstants(file)]);
  const rowsOf = (table: string): readonly TableRow[] =>
    imported.tables.get(table) ?? tableRows(file, table);
  const entries: RawSettingsEntry[] = [];
  let computed = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const spec = ELEMENTS[node.tagName.getText(file)];
      if (spec) {
        const props = attributes(node);
        const label = literal(props.get(spec.label), constants);
        const listed = terms(props.get('searchTerms'));
        // `searchTerms={[]}` keeps an element out of search: a message that happens to sit in a row.
        if (listed?.length === 0) return;
        const extra = listed ?? [];
        const description =
          spec.description === null ? null : literal(props.get(spec.description), constants);
        const focus = literal(props.get('focusName'), constants);
        const common = focus === null ? {} : { focus };
        const table = label === null ? mappedTable(node, props.get(spec.label)) : null;
        if (label !== null)
          entries.push({
            kind: spec.kind,
            label,
            ...(description === null || description === '' ? {} : { description }),
            ...(extra.length === 0 ? {} : { terms: extra.join(' ') }),
            ...common,
          });
        else if (table !== null && rowsOf(table).length > 0)
          for (const row of rowsOf(table))
            entries.push({
              kind: spec.kind,
              label: row.label,
              ...(row.description === undefined ? {} : { description: row.description }),
              ...common,
            });
        else if (extra.length > 0)
          for (const name of extra) entries.push({ kind: spec.kind, label: name, ...common });
        else if (props.has(spec.label)) computed += 1;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { entries, computed };
}
