import { describe, expect, it } from 'vitest';
import { ariaCaption, ariaWords, MAX_CAPTION_CHARS } from './aria-caption';

const page = (...lines: string[]): string => lines.join('\n');

describe('the caption of a text change', () => {
  const table: readonly {
    readonly name: string;
    readonly before: string;
    readonly after: string;
    readonly caption: string | null;
  }[] = [
    {
      name: 'a renamed button',
      before: page('- heading "Invoices" [level=1]', '- button "New"'),
      after: page('- heading "Invoices" [level=1]', '- button "Create Invoice"'),
      caption: 'Button New is now Create Invoice',
    },
    {
      name: 'an added heading also used as the accessible name of its section',
      before: page('- button "Save"'),
      after: page(
        '- region "Billing":',
        '  - heading "Billing" [level=2]',
        `  - paragraph: ${'a'.repeat(MAX_CAPTION_CHARS)}`,
        '- button "Save"',
      ),
      caption: 'New: Heading Billing',
    },
    {
      name: 'a removed link',
      before: page('- link "Docs"', '- link "Home"'),
      after: page('- link "Home"'),
      caption: 'Removed: Link Docs',
    },
    {
      name: 'a changed value, and an added row, worded as two changes at most',
      before: page('- textbox "Name": Ann', '- list:', '  - listitem: a', '  - listitem: b'),
      after: page(
        '- textbox "Name": Bea',
        '- list:',
        '  - listitem: a',
        '  - listitem: b',
        '  - listitem: c',
      ),
      caption: 'Field Name is now Bea; New: Item c',
    },
    {
      name: 'a column added to a table, not the rows it renames',
      before: page('- row "Document":', '  - columnheader "Document"'),
      after: page(
        '- row "Document Owner Due":',
        '  - columnheader "Document"',
        '  - columnheader "Owner"',
        '  - columnheader "Due"',
      ),
      caption: 'New: Column Owner; New: Column Due',
    },
    {
      name: 'a change that only moves structure',
      before: page('- list:', '  - listitem: a'),
      after: page('- generic:', '  - listitem: a'),
      caption: null,
    },
    {
      name: 'the same page',
      before: page('- button "Save"', ''),
      after: page('  - button "Save"'),
      caption: null,
    },
    {
      name: 'words that look like a secret',
      before: page('- button "Save"'),
      after: page('- paragraph: key AKIAIOSFODNN7EXAMPLE'),
      caption: null,
    },
  ];

  it.each(table)('words $name', ({ before, after, caption }) => {
    expect(ariaCaption(before, after)).toBe(caption);
  });

  it('is cut at its limit, and structure alone is no text change', () => {
    const long = 'x'.repeat(300);
    const caption = ariaCaption(page('- button "a"'), page(`- button "${long}"`));
    expect(caption?.length).toBe(MAX_CAPTION_CHARS);
    // A secret that only matches whole must not slip past the scan by being cut in half.
    const straddling = ariaCaption(
      page('- button "a"'),
      page(`- button "${'x'.repeat(95)} AKIAIOSFODNN7EXAMPLE"`),
    );
    expect(straddling).toBeNull();
    // A change that words nothing (structure only) is no text change.
    expect(ariaWords(page('- list:'), page('- generic:'))).toEqual([]);
  });
});
