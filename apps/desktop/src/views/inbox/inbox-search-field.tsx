import { useDebouncedCallback } from '@mantine/hooks';
import { useRef, useState, type ReactNode } from 'react';
import { useFindFocus } from '../../shell/use-find-focus';
import { PanelSearch } from '../../shell/panel-search';

/** How long the field waits after the last keystroke before the search reaches the URL. */
export const SEARCH_DEBOUNCE_MS = 250;

/**
 * The panel's search field. It holds its own text, writes `q` to the URL once typing pauses, and follows the URL
 * when something else changes `q` (Clear Filters, a link). ⌘F focuses it while the Inbox is shown.
 */
export function InboxSearchField({
  query,
  onQuery,
}: {
  /** The URL's `q`. */
  readonly query: string | undefined;
  /** Writes `q`, or removes it for undefined. */
  readonly onQuery: (query: string | undefined) => void;
}): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  useFindFocus(input);
  const [text, setText] = useState(query ?? '');
  // The last text written to the URL: a `q` that differs from it came from elsewhere.
  const [written, setWritten] = useState(query ?? '');
  const [seen, setSeen] = useState(query);
  if (seen !== query) {
    setSeen(query);
    if ((query ?? '') !== written) {
      setText(query ?? '');
      setWritten(query ?? '');
    }
  }
  const write = useDebouncedCallback((next: string) => {
    setWritten(next);
    onQuery(next === '' ? undefined : next);
  }, SEARCH_DEBOUNCE_MS);

  return (
    <PanelSearch
      ref={input}
      aria-label="Search the Inbox"
      placeholder="Search"
      maxLength={200}
      value={text}
      onChange={(event) => {
        setText(event.currentTarget.value);
        write(event.currentTarget.value);
      }}
    />
  );
}
