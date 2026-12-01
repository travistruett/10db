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
  IntegrationCard: { kind: 'integration', label: 'name', description: null },
};

/** The file's top-level `const NAME = 'text'` declarations, which a prop may name instead of spelling out. */
function stringConstants(file: ts.SourceFile): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const d of statement.declarationList.declarations)
      if (ts.isIdentifier(d.name) && d.initializer && ts.isStringLiteralLike(d.initializer))
        found.set(d.name.text, d.initializer.text);
  }
  return found;
}

/** A prop's text when it is a string literal, a braced one, or a name bound to one at the top of the file. */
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

function attributes(
  node: ts.JsxOpeningLikeElement,
): ReadonlyMap<string, ts.JsxAttributeValue | undefined> {
  const found = new Map<string, ts.JsxAttributeValue | undefined>();
  for (const a of node.attributes.properties)
    if (ts.isJsxAttribute(a) && ts.isIdentifier(a.name)) found.set(a.name.text, a.initializer);
  return found;
}

/** The settings, cards and integration cards a source file draws with literal text, in order. */
export function extractSettingsEntries(source: string, fileName: string): Extraction {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const constants = stringConstants(file);
  const entries: RawSettingsEntry[] = [];
  let computed = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const spec = ELEMENTS[node.tagName.getText(file)];
      if (spec) {
        const props = attributes(node);
        const label = literal(props.get(spec.label), constants);
        const terms = literal(props.get('searchTerms'), constants);
        const description =
          spec.description === null ? null : literal(props.get(spec.description), constants);
        const focus = literal(props.get('focusName'), constants);
        if (label === null && terms === null) {
          if (props.has(spec.label)) computed += 1;
        } else if (label === null) {
          // A label built at run time: each comma-separated term is its own entry.
          for (const name of (terms ?? '')
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean))
            entries.push({ kind: spec.kind, label: name, ...(focus === null ? {} : { focus }) });
        } else
          entries.push({
            kind: spec.kind,
            label,
            ...(description === null || description === '' ? {} : { description }),
            ...(terms === null ? {} : { terms }),
            ...(focus === null ? {} : { focus }),
          });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { entries, computed };
}
