import type { ExtraProps } from 'streamdown';

// 10db's own steps over drawn markdown. Before the tree is built, raw HTML becomes text, so it is
// shown as written and never rendered. After it is sanitized and before rehype-harden, every image
// becomes a line saying it was not shown, and every link that is not `https:` becomes its text.
// What the builder reads is decided here; harden runs after it and is not relied on.

type HastElement = NonNullable<ExtraProps['node']>;
type HastChild = HastElement['children'][number];

const isHttps = (href: unknown): boolean => typeof href === 'string' && href.startsWith('https://');

function blockedImage(image: HastElement): HastElement {
  const alt = image.properties.alt;
  return {
    type: 'element',
    tagName: 'span',
    properties: { dataBlocked: 'image' },
    children: [{ type: 'text', value: `Image not shown: ${typeof alt === 'string' ? alt : ''}` }],
  };
}

/**
 * A parent's children with its images replaced and its unsafe links unwrapped, nested ones too. A
 * stack, never a spread into a call, so a parent with any number of children is read in one pass.
 */
function cleaned(children: readonly HastChild[]): HastChild[] {
  const out: HastChild[] = [];
  const stack = children.toReversed();
  for (let child = stack.pop(); child !== undefined; child = stack.pop()) {
    if (child.type !== 'element') out.push(child);
    else if (child.tagName === 'img') out.push(blockedImage(child));
    else if (child.tagName === 'a' && !isHttps(child.properties.href))
      for (let i = child.children.length - 1; i >= 0; i -= 1) {
        const inner = child.children[i];
        if (inner !== undefined) stack.push(inner);
      }
    else out.push(child);
  }
  return out;
}

/**
 * The rehype plugin. This step walks the tree with a stack; the parser and the other plugins
 * recurse, and a text nested too deep for them throws, which `MarkdownBoundary` shows plain.
 */
export function rehypeAgentSafety() {
  return (tree: { children: HastChild[] }): void => {
    const stack: { children: HastChild[] }[] = [tree];
    for (let parent = stack.pop(); parent !== undefined; parent = stack.pop()) {
      parent.children = cleaned(parent.children);
      for (const child of parent.children) if (child.type === 'element') stack.push(child);
    }
  };
}

/** A markdown (mdast) node, as far as the steps over it read one. */
interface MarkdownNode {
  type: string;
  value?: string;
  url?: string;
  title?: string | null;
  alt?: string | null;
  label?: string | null;
  identifier?: string;
  meta?: string | null;
  children?: MarkdownNode[];
}

const textNode = (value: string): MarkdownNode => ({ type: 'text', value });

const paragraph = (value: string): MarkdownNode => ({
  type: 'paragraph',
  children: [textNode(value)],
});

/** Where a link or image points, with its title. */
const addressOf = (node: MarkdownNode): string =>
  node.title ? `${node.url ?? ''} “${node.title}”` : (node.url ?? '');

/** Whether a link's own words are its whole address, as a bare one's are. */
function readsAsItsAddress(link: MarkdownNode): boolean {
  const [only, ...more] = link.children ?? [];
  if (link.title || more.length > 0 || only?.value === undefined) return false;
  return [only.value, `http://${only.value}`, `mailto:${only.value}`].includes(link.url ?? '');
}

/** A node with what drawing it would leave unseen written beside it. */
function spelled(node: MarkdownNode): MarkdownNode[] {
  const name = node.label ?? node.identifier ?? '';
  switch (node.type) {
    case 'link':
      return readsAsItsAddress(node) ? [node] : [node, textNode(` (${addressOf(node)})`)];
    case 'image':
      return [{ ...node, alt: [node.alt, `(${addressOf(node)})`].filter(Boolean).join(' ') }];
    // With no definition left, a reference to one reads as it was written.
    case 'definition':
      return [paragraph(`[${name}]: ${addressOf(node)}`)];
    case 'footnoteDefinition':
      return [paragraph(`[^${name}]:`), ...(node.children ?? [])];
    case 'footnoteReference':
      return [textNode(`[^${name}]`)];
    case 'code':
      return [node.meta ? { ...node, value: `${node.meta}\n${node.value ?? ''}` } : node];
    default:
      return [node];
  }
}

/**
 * The remark plugin for text the builder approves sending: every link's and image's address is written out,
 * and what is drawn only when something points at it (a link definition, a footnote) is drawn where it
 * stands. Walks with a stack.
 */
export function remarkSpellAddresses() {
  return (tree: MarkdownNode): void => {
    const stack: MarkdownNode[] = [tree];
    for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
      if (node.children === undefined) continue;
      node.children = node.children.flatMap(spelled);
      for (const child of node.children) stack.push(child);
    }
  };
}

/** Parents whose children are blocks, where raw HTML becomes a paragraph of its text. */
const FLOW_PARENTS: ReadonlySet<string> = new Set([
  'root',
  'blockquote',
  'listItem',
  'footnoteDefinition',
]);

/**
 * The remark plugin: every raw HTML node, block or inline, becomes text with the same value, so
 * `<host>` or `Promise<void>` reads as written and no markup is ever rendered. Walks with a stack.
 */
export function remarkHtmlAsText() {
  return (tree: MarkdownNode): void => {
    const stack: MarkdownNode[] = [tree];
    for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
      const children = node.children;
      if (children === undefined) continue;
      const flow = FLOW_PARENTS.has(node.type);
      node.children = children.map((child): MarkdownNode => {
        if (child.type !== 'html') return child;
        const text = { type: 'text', value: child.value ?? '' };
        return flow ? { type: 'paragraph', children: [text] } : text;
      });
      for (const child of node.children) stack.push(child);
    }
  };
}
