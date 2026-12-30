import { useSyncExternalStore } from 'react';
import { createListeners } from '../shell/listeners';

// Whether dictated words are tidied by the project's account (the default), kept across restarts. A
// cleared or blocked store means on; the choice then lasts only until the window closes.

const KEY = 'tendb.dictation.tidy';
const OFF = 'off';

const listeners = createListeners();
let inMemory = true;

export function readTidyUp(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== OFF;
  } catch {
    return inMemory;
  }
}

function write(on: boolean): void {
  inMemory = on;
  try {
    if (on) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, OFF);
  } catch {
    // The in-memory choice stands.
  }
  listeners.notify();
}

export function useTidyUp(): { readonly on: boolean; readonly set: (on: boolean) => void } {
  return { on: useSyncExternalStore(listeners.subscribe, readTidyUp), set: write };
}
