import { useEffect, useRef, useState, type FocusEvent, type RefObject } from 'react';

/**
 * Whether the builder is using an ask box: from the moment it takes the focus until they turn to the rest of the
 * surface it stands in (`within`, a selector). A menu it opens lies outside the surface and is still its own. The box
 * shrinks as it is left, which moves what stands over it, so a press elsewhere counts once it is a whole click:
 * shrinking as the button goes down would slide what was pressed out from under the pointer.
 */
export function useAskInUse(
  box: RefObject<HTMLElement | null>,
  within: string,
): {
  readonly inUse: boolean;
  readonly onFocus: () => void;
  readonly onBlur: (event: FocusEvent) => void;
  /** Puts the box back to rest, for a key that leaves it. */
  readonly leave: () => void;
} {
  const [inUse, setInUse] = useState(false);
  const pressing = useRef(false);
  useEffect(() => {
    if (!inUse) return;
    const onPress = (): void => {
      pressing.current = true;
    };
    const onRelease = (): void => {
      pressing.current = false;
    };
    const onClick = ({ target }: MouseEvent): void => {
      if (!(target instanceof Element) || box.current?.contains(target)) return;
      if (target.closest(within) !== null) setInUse(false);
    };
    const capture = { capture: true };
    document.addEventListener('pointerdown', onPress, capture);
    document.addEventListener('pointerup', onRelease, capture);
    document.addEventListener('pointercancel', onRelease, capture);
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('pointerdown', onPress, capture);
      document.removeEventListener('pointerup', onRelease, capture);
      document.removeEventListener('pointercancel', onRelease, capture);
      document.removeEventListener('click', onClick);
      pressing.current = false;
    };
  }, [inUse, box, within]);
  return {
    inUse,
    onFocus: () => {
      setInUse(true);
    },
    // The keyboard's way out. Focus that lands on the surface as a whole says nothing.
    onBlur: ({ relatedTarget }) => {
      if (pressing.current) return;
      if (!(relatedTarget instanceof Element) || box.current?.contains(relatedTarget)) return;
      const surface = relatedTarget.closest(within);
      if (surface !== null && surface !== relatedTarget) setInUse(false);
    },
    leave: () => {
      setInUse(false);
    },
  };
}
