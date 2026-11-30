import { Button } from '@mantine/core';
import { useEffect, useEffectEvent, useRef } from 'react';

/** How far below the column's visible end the row asks for the next cards, so they are drawn before they show. */
const AHEAD = '0px 0px 400px 0px';

/**
 * The last row of a column that holds more cards than it draws: it asks for the next ones as it scrolls
 * into view, and its button does the same for a click or the keyboard.
 */
export function LoadMoreRow({
  page,
  label,
  onMore,
}: {
  /** How many cards are drawn: each new page observes again, so a row still in view asks again. */
  readonly page: number;
  readonly label: string;
  readonly onMore: () => void;
}) {
  const row = useRef<HTMLLIElement>(null);
  const more = useEffectEvent(onMore);
  useEffect(() => {
    const element = row.current;
    if (element === null) return;
    // Watched against the column's own scroll area (Mantine's viewport), so the margin reaches below its end.
    const root = element.closest('[data-scrollarea-viewport]');
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) more();
      },
      { root, rootMargin: AHEAD },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [page]);
  return (
    <li ref={row} style={{ display: 'flex', justifyContent: 'center' }}>
      <Button variant="subtle" color="gray" size="compact-xs" onClick={onMore}>
        {label}
      </Button>
    </li>
  );
}
