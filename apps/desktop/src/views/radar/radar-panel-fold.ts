import { createContext, useContext, useEffect } from 'react';

/** Lets a Radar page fold the panel away while it needs the width, as Sessions' list folds while a Plan is open. */
export const RadarPanelFoldContext = createContext<(folded: boolean) => void>(() => undefined);

/** Folds Radar's panel while `folded` is true and the caller is mounted; the panel returns when either ends. */
export function useFoldRadarPanel(folded: boolean): void {
  const fold = useContext(RadarPanelFoldContext);
  useEffect(() => {
    fold(folded);
    return () => {
      fold(false);
    };
  }, [fold, folded]);
}
