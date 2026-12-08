import { Code } from '@mantine/core';
import { Fragment } from 'react';
import { fencedBlocks } from './fenced-blocks';

/** Each backtick pair as code; an unpaired or empty pair stays as typed. */
function InlineSpans({ text }: { readonly text: string }) {
  const parts = text.split('`');
  return (
    <>
      {parts.map((part, index) => {
        const key = `${String(index)}:${part}`;
        if (index % 2 === 0) return <Fragment key={key}>{part}</Fragment>;
        // A backtick with no partner after it, or a pair around nothing, is the text itself.
        if (index === parts.length - 1) return <Fragment key={key}>{`\`${part}`}</Fragment>;
        if (part === '') return <Fragment key={key}>``</Fragment>;
        return <Code key={key}>{part}</Code>;
      })}
    </>
  );
}

/**
 * Text that names paths and commands in backticks, as the daemon writes notices and cards: a fenced
 * block is drawn as a code block and each backtick pair as code, the backticks dropped. Only text and
 * `Code` are drawn, never markup, so text from agents and tools stays text.
 */
export function CodeSpans({ text }: { readonly text: string }) {
  return (
    <>
      {fencedBlocks(text).map((piece, index) => {
        const key = `${String(index)}:${piece.text}`;
        return piece.block ? (
          // A `code` drawn as a block, not a `pre`: callers put this inside a paragraph.
          <Code
            key={key}
            display="block"
            p="xs"
            my={4}
            // The exact command or output is read closely, so a dimmed notice never dims it.
            c="var(--mantine-color-text)"
            style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
          >
            {piece.text}
          </Code>
        ) : (
          <InlineSpans key={key} text={piece.text} />
        );
      })}
    </>
  );
}
