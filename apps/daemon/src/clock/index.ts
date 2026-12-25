import { meteredCallback, WorkKind } from '../slow-work';

export interface Timer {
  cancel(): void;
}

export interface Clock {
  now(): Date;
  setTimeout(fn: () => void, ms: number): Timer;
}

export const systemClock: Clock = {
  now: () => new Date(),
  setTimeout(fn, ms) {
    // Every timer of the daemon is set here, so each tick is timed as a unit of work.
    const handle = setTimeout(meteredCallback(WorkKind.Timer, fn), ms);
    return {
      cancel: () => {
        clearTimeout(handle);
      },
    };
  },
};

export { ManualClock } from './manual-clock';
export { pause } from './pause';
export { timerAt } from './timer-at';
export { createSyncSchedule } from './sync-schedule';
export { repeating } from './repeating';
