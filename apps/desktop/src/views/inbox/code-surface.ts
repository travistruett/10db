/** Light-scheme Code takes the card's own color, so it needs a surface and an edge of its own. */
export const CODE_SURFACE = {
  background: 'var(--mantine-color-default-hover)',
  border: '1px solid var(--mantine-color-default-border)',
} as const;

/** What an answer approves, in a block: whole, its line breaks kept, and wrapped at a space where there is one. */
export const APPROVED_TEXT = {
  ...CODE_SURFACE,
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
} as const;
