import { EventType, type DaemonEvent } from '@10db/contracts';
import { getRadarSettings, listDueResearchTopics, nextResearchTopicDue } from '@10db/db';
import { timerAt, type Clock, type Timer } from '../clock';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import type { RadarTopics } from './topics';

// One timer wakes at the earliest next time among the active topics and re-arms, as the nightly backup's does.
// A topic due while the daemon was down runs once when it starts, and its next time moves on from then.

export interface RadarSchedule {
  /** Runs what is due now (a topic missed while the daemon was down), then arms the timer. */
  start(): void;
  /** Reads the topics and settings again and sets the timer for the earliest next time. */
  rearm(): void;
  stop(): void;
}

export interface RadarScheduleDeps {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly log: Logger;
  readonly topics: Pick<RadarTopics, 'runScheduled' | 'skipDue'>;
  /** Told of every event; a topic that changed re-arms the timer. Returns what ends the subscription. */
  readonly subscribe: (listener: (event: DaemonEvent) => void) => () => void;
}

export function createRadarSchedule(deps: RadarScheduleDeps): RadarSchedule {
  const { state, clock, log } = deps;
  let timer: Timer | null = null;
  let unsubscribe: (() => void) | null = null;
  let stopped = false;

  const fire = (): void => {
    timer = null;
    if (stopped) return;
    if (!getRadarSettings(state.db).paused) {
      const now = clock.now().toISOString();
      for (const topic of listDueResearchTopics(state.db, now)) {
        try {
          deps.topics.runScheduled(topic.id);
        } catch (error) {
          log.error({ err: error, topicId: topic.id }, 'a scheduled topic could not run');
          // Left due, it would fire again at once: its next time moves on.
          try {
            deps.topics.skipDue(topic.id);
          } catch (again) {
            log.error({ err: again, topicId: topic.id }, 'a failed topic could not be moved on');
          }
        }
      }
    }
    rearm();
  };

  const rearm = (): void => {
    timer?.cancel();
    timer = null;
    if (stopped || getRadarSettings(state.db).paused) return;
    const next = nextResearchTopicDue(state.db);
    if (next === null) return;
    timer = timerAt(clock, new Date(next), fire);
  };

  return {
    start() {
      unsubscribe = deps.subscribe((event) => {
        if (event.type === EventType.ResearchTopicChanged) rearm();
      });
      fire();
    },
    rearm,
    stop() {
      stopped = true;
      timer?.cancel();
      unsubscribe?.();
    },
  };
}
