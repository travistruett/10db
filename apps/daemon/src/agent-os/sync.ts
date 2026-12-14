import { isAbsolute, join } from 'node:path';
import {
  AgentOsState,
  ConflictError,
  InvalidError,
  KnowledgeScope,
  PrincipleKind,
  type AgentOsApply,
  type AgentOsRow,
  type AgentOsStatus,
} from '@10db/contracts';
import {
  currentPrincipleFor,
  deleteAppSetting,
  getAppSetting,
  listProjects,
  setAppSetting,
  type DbReader,
} from '@10db/db';
import { z } from 'zod';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import { settleAgentOsCard, withdrawAgentOsCard } from '../inbox';
import { createPrinciple, supersedePrincipleRecord } from '../knowledge';
import type { Logger } from '../log';
import { readPrinciplesFile, type AgentOsRead } from './principles-file';

const FOLDER_KEY = 'agent_os.folder';
const SOURCE = { via: 'agent_os' } as const;

/** How often the file is read again: an edit to it is seen within a minute. */
const SWEEP_MS = 60_000;

export interface AgentOsSync {
  status(): AgentOsStatus;
  /** Null returns to the default folder; the card follows the new folder at once. */
  setFolder(folder: string | null): AgentOsStatus;
  /** Compares agent-os with Knowledge now and keeps the Inbox card in step. */
  check(): void;
  /** Takes agent-os's words for one principle: its record is superseded, or added when there is none. */
  apply(input: AgentOsApply): void;
  start(): void;
  stop(): void;
}

const recorded = (db: DbReader, topicKey: string) =>
  currentPrincipleFor(db, topicKey, { scope: KnowledgeScope.You });

/** Where the builder's principles in agent-os differ from their All Projects records. */
function differences(db: DbReader, read: AgentOsRead & { state: 'found' }): AgentOsRow[] {
  return read.principles.flatMap((principle) => {
    const words = recorded(db, principle.topicKey)?.statement;
    if (words?.replace(/\s+/g, ' ').trim() === principle.statement) return [];
    return [{ ...principle, recorded: words ?? null }];
  });
}

export function createAgentOsSync(deps: {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly builderHome: string;
  /** Read until Settings names a folder; absent, `Projects/agent-os` in the builder's home. */
  readonly defaultFolder?: string;
}): AgentOsSync {
  let timer: Timer | null = null;
  let started = false;

  function folder(): string {
    const stored = z.string().safeParse(getAppSetting(deps.state.db, FOLDER_KEY)).data;
    return stored ?? deps.defaultFolder ?? join(deps.builderHome, 'Projects', 'agent-os');
  }

  const read = (): AgentOsRead => readPrinciplesFile(folder());

  function check(): void {
    const found = read();
    deps.state.write((ctx) => {
      if (found.state === AgentOsState.Found)
        settleAgentOsCard(ctx, folder(), differences(ctx.tx, found));
      else withdrawAgentOsCard(ctx);
    });
  }

  function status(): AgentOsStatus {
    const found = read();
    return {
      folder: folder(),
      state: found.state,
      principles: found.state === AgentOsState.Found ? found.principles.length : 0,
    };
  }

  function loop(): void {
    try {
      check();
    } catch (error) {
      deps.logger.error(
        { err: error instanceof Error ? error.message : String(error) },
        'agent-os check failed',
      );
    }
    if (started) timer = deps.clock.setTimeout(loop, SWEEP_MS);
  }

  return {
    status,
    check,
    setFolder(chosen) {
      // A leading ~ is the builder's home, as they would type it.
      const path = chosen?.replace(/^~(?=$|\/)/, deps.builderHome) ?? null;
      if (path !== null && !isAbsolute(path))
        throw new InvalidError('folder: give the whole path, such as ~/Projects/agent-os');
      deps.state.write((ctx) => {
        if (path === null) deleteAppSetting(ctx, FOLDER_KEY);
        else setAppSetting(ctx, FOLDER_KEY, path);
      });
      check();
      return status();
    },
    apply({ topicKey, statement }) {
      const found = read();
      const principle =
        found.state === AgentOsState.Found
          ? found.principles.find((p) => p.topicKey === topicKey)
          : undefined;
      if (principle?.statement !== statement) {
        check();
        throw new ConflictError(
          `agent-os no longer says that about ${topicKey}; read the card again`,
        );
      }
      deps.state.write((ctx) => {
        const current = recorded(ctx.tx, topicKey);
        if (current) {
          supersedePrincipleRecord(ctx, current.id, { statement, source: SOURCE });
          return;
        }
        const project = listProjects(ctx.tx)[0];
        if (project === undefined) throw new ConflictError('Add a project to 10db first');
        createPrinciple(ctx, project.id, {
          scope: KnowledgeScope.You,
          statement,
          topicKey,
          // The builder's principles bind every agent, as their other All Projects rules do.
          kind: PrincipleKind.Policy,
          source: SOURCE,
        });
      });
      check();
    },
    start() {
      started = true;
      timer ??= deps.clock.setTimeout(loop, 0);
    },
    stop() {
      started = false;
      timer?.cancel();
      timer = null;
    },
  };
}
