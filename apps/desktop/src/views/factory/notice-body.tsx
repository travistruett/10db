import { Code, Spoiler, Text } from '@mantine/core';
import { Fragment } from 'react';
import { WebLink } from '../../conversation/web-link';
import { ExternalLink } from '../board/pull-request-link';
import { linkWords, noticeParts, type NoticePart } from './activity-words';

/** About eight lines: a body past it is a list of internals, folded under Show All. */
const SHOWN_PX = 170;

function Part({ part }: { readonly part: NoticePart }) {
  if (part.kind === 'text') return <Fragment>{part.text}</Fragment>;
  if (part.kind === 'code') return <Code style={{ overflowWrap: 'anywhere' }}>{part.text}</Code>;
  // GitHub opens at once, as a pull request's link does everywhere. A body can hold an agent's words, so a link to
  // anywhere else asks first, as a link in a chat does.
  return part.url.startsWith('https://github.com/') ? (
    <span title={part.url}>
      <ExternalLink url={part.url} label={linkWords(part.url)} inText />
    </span>
  ) : (
    <WebLink href={part.url}>{linkWords(part.url)}</WebLink>
  );
}

/** What a notice says in full, with its links open to a press and the paths it names set as code. */
export function NoticeBody({ text }: { readonly text: string }) {
  return (
    <Spoiler maxHeight={SHOWN_PX} showLabel="Show All" hideLabel="Show Less">
      <Text size="sm" component="div" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {noticeParts(text).map((part, index) => (
          // A part is its place in the text, which never reorders.
          <Part key={index} part={part} />
        ))}
      </Text>
    </Spoiler>
  );
}
