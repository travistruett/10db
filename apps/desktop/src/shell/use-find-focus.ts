import { useEffect, useRef, useState, type RefObject } from 'react';
import { useFrameSlots } from './frame-slots';

/** ⌘F, while the panel's page is shown, unfolds a folded panel and then focuses and selects its search. */
export function useFindFocus(input: RefObject<HTMLInputElement | null>): void {
  const { panelShown, showPanel } = useFrameSlots();
  // The field takes focus once the panel is there to hold it.
  const wantsFocus = useRef(false);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'f') return;
      // A modal owns the keyboard while it is open.
      if (document.querySelector('[role="dialog"][aria-modal="true"]') !== null) return;
      event.preventDefault();
      showPanel();
      wantsFocus.current = true;
      setAsked((count) => count + 1);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [showPanel]);
  useEffect(() => {
    if (!wantsFocus.current || !panelShown) return;
    wantsFocus.current = false;
    input.current?.focus();
    input.current?.select();
  }, [asked, panelShown, input]);
}
