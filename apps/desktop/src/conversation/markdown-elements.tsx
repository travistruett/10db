import { Anchor, Box, Code, List, Table, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Components, ExtraProps } from 'streamdown';
import { openWebLink } from '../desktop/tauri';
import { CodeBlock } from './code-block';
import classes from './markdown.module.css';

// One Mantine element per markdown tag. A link never navigates the window: a click asks the
// builder to confirm its host, then opens it in the browser (`openWebLink`), and its address is
// never in the page.

/** A heading, marked with the source line it starts on so a view can scroll to a section. */
function Heading(props: {
  readonly order: 1 | 2 | 3 | 4 | 5 | 6;
  readonly size: number;
  readonly node: ExtraProps['node'];
  readonly children: ReactNode;
}) {
  return (
    <Title
      order={props.order}
      fz={props.size}
      fw={600}
      c="bright"
      mt="sm"
      mb={4}
      data-line={props.node?.position?.start.line}
    >
      {props.children}
    </Title>
  );
}

type HastNode = NonNullable<ExtraProps['node']>['children'][number];

/** The text under `node`, read with a stack, so a deep tree never recurses. */
function textOf(node: HastNode): string {
  let text = '';
  const stack: HastNode[] = [node];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (next.type === 'text') text += next.value;
    else if (next.type === 'element')
      for (let i = next.children.length - 1; i >= 0; i -= 1) {
        const child = next.children[i];
        if (child !== undefined) stack.push(child);
      }
  }
  return text;
}

/** A fence's code and the language its `language-…` class names, or null. */
function fenceOf(pre: ExtraProps['node']): { code: string; language: string | null } {
  const code = pre?.children.find((c) => c.type === 'element' && c.tagName === 'code');
  if (code?.type !== 'element')
    return { code: pre === undefined ? '' : textOf(pre), language: null };
  const classes = [code.properties.className].flat();
  const language = classes
    .map((c) => (typeof c === 'string' && c.startsWith('language-') ? c.slice(9) : null))
    .find((l) => l !== null);
  // A fence's text ends in the newline before its closing backticks.
  return { code: textOf(code).replace(/\n$/, ''), language: language ?? null };
}

/** A line in place of an image, which is never drawn. */
function NotShown({ children }: { readonly children: ReactNode }) {
  return (
    <Text span size="xs" c="dimmed">
      {children}
    </Text>
  );
}

/** Whether a link's confirm is open: a second click or Enter while it is asks nothing more. */
let asking = false;

function open(href: string): void {
  if (asking) return;
  asking = true;
  openWebLink(href)
    .catch((error: unknown) => {
      console.warn('10db: the link did not open', error);
    })
    .finally(() => {
      asking = false;
    });
}

/**
 * An `https:` link (10db's safety step has unwrapped every other kind). Its address lives only in
 * this closure and in its title, never in an `href`, so a middle-click, a context menu's Open or a
 * drag has nothing to open; a click or Enter asks the builder through `openWebLink`.
 */
function Link({ href, children }: { readonly href: unknown; readonly children: ReactNode }) {
  if (typeof href !== 'string') return <>{children}</>;
  return (
    <Anchor
      role="link"
      tabIndex={0}
      // Underlined, so a link in a sentence never relies on color alone (WCAG 1.4.1).
      underline="always"
      title={href}
      style={{ cursor: 'pointer' }}
      onClick={(event) => {
        event.preventDefault();
        open(href);
      }}
      onKeyDown={(event) => {
        // A held Enter repeats; only its first press opens.
        if (event.key !== 'Enter' || event.repeat) return;
        event.preventDefault();
        open(href);
      }}
    >
      {children}
    </Anchor>
  );
}

export const MARKDOWN_ELEMENTS: Components = {
  p: ({ children }) => (
    <Text size="sm" lh={1.6} my={6}>
      {children}
    </Text>
  ),
  h1: ({ node, children }) => (
    <Heading order={1} size={17} node={node}>
      {children}
    </Heading>
  ),
  h2: ({ node, children }) => (
    <Heading order={2} size={15} node={node}>
      {children}
    </Heading>
  ),
  h3: ({ node, children }) => (
    <Heading order={3} size={14} node={node}>
      {children}
    </Heading>
  ),
  h4: ({ node, children }) => (
    <Heading order={4} size={14} node={node}>
      {children}
    </Heading>
  ),
  h5: ({ node, children }) => (
    <Heading order={5} size={14} node={node}>
      {children}
    </Heading>
  ),
  h6: ({ node, children }) => (
    <Heading order={6} size={14} node={node}>
      {children}
    </Heading>
  ),
  ul: ({ children }) => (
    <List size="sm" className={classes['list']}>
      {children}
    </List>
  ),
  ol: ({ children }) => (
    <List type="ordered" size="sm" className={classes['list']}>
      {children}
    </List>
  ),
  li: ({ children }) => <List.Item>{children}</List.Item>,
  inlineCode: ({ children }) => <Code>{children}</Code>,
  pre: ({ node }) => <CodeBlock {...fenceOf(node)} />,
  code: ({ children }) => <code>{children}</code>,
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  // 10db's safety step marks the line it puts in place of an image. Streamdown's fade wraps each new
  // word of a streaming reply in a span it marks, timed by the custom properties in its style; it runs
  // after the sanitizer, so no span from the agent's text carries either.
  span: ({ node, children, style }) =>
    node?.properties['dataBlocked'] === 'image' ? (
      <NotShown>{children}</NotShown>
    ) : node?.properties['data-sd-animate'] === true ? (
      <span data-sd-animate="" style={style}>
        {children}
      </span>
    ) : (
      <span>{children}</span>
    ),
  img: ({ alt }) => <NotShown>{`Image not shown: ${alt ?? ''}`}</NotShown>,
  table: ({ children }) => (
    // A table wider than the text scrolls on its own, so it never pushes the conversation sideways.
    <Box my={6} style={{ overflowX: 'auto' }}>
      <Table fz="sm" withRowBorders>
        {children}
      </Table>
    </Box>
  ),
  thead: ({ children }) => <Table.Thead>{children}</Table.Thead>,
  tbody: ({ children }) => <Table.Tbody>{children}</Table.Tbody>,
  tr: ({ children }) => <Table.Tr>{children}</Table.Tr>,
  th: ({ children }) => <Table.Th>{children}</Table.Th>,
  td: ({ children }) => <Table.Td>{children}</Table.Td>,
  blockquote: ({ children }) => <blockquote className={classes['quote']}>{children}</blockquote>,
};
