import { Anchor } from '@mantine/core';
import type { ReactNode } from 'react';
import { openWebLink } from '../desktop/tauri';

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
 * An `https:` link from text an agent may have written. Its address lives only in
 * this closure and in its title, never in an `href`, so a middle-click, a context menu's Open or a
 * drag has nothing to open; a click or Enter asks the builder through `openWebLink`.
 */
export function WebLink({
  href,
  children,
}: {
  readonly href: string;
  readonly children: ReactNode;
}) {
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
