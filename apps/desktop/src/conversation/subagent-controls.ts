import { createContext, useContext } from 'react';

/**
 * What a screen that can act on a session's subagents tells the rows that draw them. A screen with none
 * (a lane's log, a research run) provides nothing: its rows say what is stored and offer no stop.
 */
export interface SubagentControls {
  /** The task ids the session says run now; null while the stored runs are to be trusted. */
  readonly live: ReadonlySet<string> | null;
  readonly stop: (taskId: string) => void;
  /** The task id a stop is on its way for, or null. */
  readonly stopping: string | null;
}

const Context = createContext<SubagentControls | null>(null);

export const SubagentControlsProvider = Context;

export const useSubagentControls = (): SubagentControls | null => useContext(Context);
