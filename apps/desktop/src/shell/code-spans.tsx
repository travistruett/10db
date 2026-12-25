import { Code } from '@mantine/core';
import { Fragment } from 'react';
import { fencedBlocks } from './fenced-blocks';
import { codeSpans } from './inline-code';

/** Each backtick span as code, as markdown reads it; a run with no closer stays as typed. */
function InlineSpans({ text }: { readonly text: string }) {
  return codeSpans(text).map((part, index) =>
    // A part is its place in the text, which never reorders.
    part.code ? <Code key={index}>{part.text}</Code> : <Fragment key={index}>{part.text}</Fragment>,
  );
}

/**
 * Text that names paths and commands in backticks, as the daemon writes notices and cards: a fenced
 * block is drawn as a code block and each backtick span as code, the backticks dropped. Only text and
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
