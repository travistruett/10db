import { Code } from '@mantine/core';
import type { ReactNode } from 'react';
import { codeSpans } from '../../../../shell/inline-code';

// A reviewer's or a decision's words with their code spans drawn as code.

export function CodeSpans({ text }: { readonly text: string }): ReactNode {
  return codeSpans(text).map((part, i) =>
    // A part is its place in the text, which never reorders.
    part.code ? <Code key={i}>{part.text}</Code> : <span key={i}>{part.text}</span>,
  );
}
