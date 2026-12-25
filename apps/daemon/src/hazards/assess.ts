import { HazardEntryKind, type HazardRemoval, type ProjectId } from '@10db/contracts';
import {
  applyHazardAdditions,
  getProject,
  reconcileHazardAssessment,
  recordHazardRead,
} from '@10db/db';
import type { StateStore } from '../events';
import type { Clock, Timer } from '../clock';
import { askWithin, type AreaNamer } from '../folders';
import type { Git } from '../git';
import type { Logger } from '../log';
import { checkAssessment, staleAdditions, type CheckInput } from './check';
import { assessmentPrompt } from './prompt';
import { readRepoText, readWholeFiles } from './repo-text';
import { setHazardRemovalCard } from './removal-card';

/** How long the model may take to answer before the look is given up and nothing changes. */
export const ASSESS_MS = 90_000;
/** How long a commit that changed a manifest waits, so a burst of commits is one look. */
export const SCHEDULE_MS = 15_000;

export type AssessOutcome =
  | {
      readonly ok: true;
      /** How many entries this look added to the hazards. */
      readonly added: number;
      /** How many changes the Inbox card now waits on the builder for. */
      readonly removals: number;
    }
  | { readonly ok: false; readonly message: string };

export interface HazardAssessor {
  /**
   * Reads the project's main checkout and saves what the repository shows: additions apply, and a
   * removal or narrowing raises the project's one Inbox card. A look already running is joined. When
   * the model is unavailable or slow nothing changes.
   */
  assess(projectId: ProjectId, signal?: AbortSignal): Promise<AssessOutcome>;
  /** Asks for a look soon, in the background; calls close together make one. */
  schedule(projectId: ProjectId): void;
  /** Cancels what is waiting to run. */
  stop(): void;
}

export interface AssessorDeps {
  readonly state: StateStore;
  readonly git: Pick<Git, 'survey' | 'commitAt' | 'fileAt' | 'operation'>;
  /** The model question the areas use: it gets text and no tool. Null when there is no model. */
  readonly asker: AreaNamer | null;
  readonly logger: Logger;
  readonly clock: Clock;
  /** Overrides `ASSESS_MS`. */
  readonly askMs?: number;
  /** Overrides `SCHEDULE_MS`. */
  readonly scheduleMs?: number;
}

const fail = (message: string): AssessOutcome => ({ ok: false, message });

const same = (a: HazardRemoval, b: HazardRemoval): boolean =>
  a.hazard === b.hazard && a.kind === b.kind && a.value === b.value;

export function createHazardAssessor(deps: AssessorDeps): HazardAssessor {
  const running = new Map<
    ProjectId,
    { readonly promise: Promise<AssessOutcome>; readonly stop: AbortController }
  >();
  const waiting = new Map<ProjectId, Timer>();
  const trailing = new Set<ProjectId>();
  const lastSuccessful = new Map<ProjectId, string>();
  let stopped = false;
  const hasStopped = (): boolean => stopped;

  async function look(
    projectId: ProjectId,
    signal: AbortSignal | undefined,
    skipUnchanged: boolean,
  ): Promise<AssessOutcome> {
    const aborted = (): boolean => signal?.aborted === true;
    if (hasStopped()) return fail('Hazard assessment has stopped.');
    if (deps.asker === null) return fail('There is no model to read the project with.');
    const project = getProject(deps.state.db, projectId);
    if (project.archivedAt) return fail('This project is archived.');
    const text = await readRepoText(deps.git, project.repoPath);
    if (text === null) return fail("10db couldn't read this project's files.");
    const settings = (value: typeof project): string =>
      JSON.stringify({
        repoPath: value.repoPath,
        archivedAt: value.archivedAt,
        hazards: value.hazards,
        areas: value.areas,
        gateCommand: value.gateCommand,
        precheckCommand: value.precheckCommand,
        changedCheckCommand: value.changedCheckCommand,
      });
    if (hasStopped() || aborted()) return fail('Hazard assessment has stopped.');
    const currentAfterRead = getProject(deps.state.db, projectId);
    if (settings(currentAfterRead) !== settings(project))
      return fail('The project changed during assessment, so nothing changed.');
    const inputKey = `${text.commit}\n${settings(project)}`;
    if (skipUnchanged && lastSuccessful.get(projectId) === inputKey)
      return { ok: true, added: 0, removals: 0 };
    // What the builder took out in Settings since the last look is declined before anything is proposed.
    const recorded = deps.state.write((ctx) => reconcileHazardAssessment(ctx, projectId));
    const input: CheckInput = {
      tracked: text.tracked,
      lines: new Map(text.files.map((f) => [f.path, f.lines])),
      hazards: project.hazards,
      areaNames: project.areas.map((a) => a.name),
      gateCommands: [
        project.gateCommand,
        project.precheckCommand,
        project.changedCheckCommand,
      ].filter((c): c is string => c !== null),
      kept: recorded.kept,
      declined: recorded.declined,
    };
    const reply = await askWithin(
      deps.asker,
      assessmentPrompt({
        text,
        hazards: project.hazards,
        areaNames: input.areaNames,
        gateCommands: input.gateCommands,
      }),
      deps.askMs ?? ASSESS_MS,
      signal,
      project,
      deps.clock,
    );
    if (reply === null) return fail('The model was not available in time, so nothing changed.');
    if (hasStopped() || aborted()) return fail('Hazard assessment has stopped.');
    const current = getProject(deps.state.db, projectId);
    if (settings(current) !== settings(project))
      return fail('The project changed during assessment, so nothing changed.');
    // The files that showed 10db's earlier commands, to see whether they still name them.
    const evidenceFiles = await readWholeFiles(
      deps.git,
      project.repoPath,
      text.commit,
      recorded.additions
        .filter((a) => a.kind === HazardEntryKind.Command)
        .map((a) => a.evidence.file),
    );
    if ((await deps.git.commitAt(project.repoPath, 'HEAD')) !== text.commit)
      return fail('The repository changed during assessment, so nothing changed.');
    if (hasStopped() || aborted()) return fail('Hazard assessment has stopped.');
    const currentAfterCommit = getProject(deps.state.db, projectId);
    if (settings(currentAfterCommit) !== settings(project))
      return fail('The project changed during assessment, so nothing changed.');
    const checked = checkAssessment(reply, input);
    if (checked === null) return fail("The model's answer could not be used, so nothing changed.");
    // Evidence 10db found earlier that the repository no longer shows is proposed for removal too.
    const removals = [...checked.removals];
    for (const stale of staleAdditions(recorded.additions, text.tracked, evidenceFiles)) {
      if (!removals.some((r) => same(r, stale))) removals.push(stale);
    }
    // One write: the additions apply, the read is recorded and the card says exactly what is left to ask.
    const added = deps.state.write((ctx) => {
      const applied = applyHazardAdditions(ctx, projectId, checked.additions);
      recordHazardRead(ctx, projectId, text.commit);
      setHazardRemovalCard(ctx, getProject(ctx.tx, projectId), removals);
      return applied.length;
    });
    const afterWrite = getProject(deps.state.db, projectId);
    lastSuccessful.set(projectId, `${text.commit}\n${settings(afterWrite)}`);
    return { ok: true, added, removals: removals.length };
  }

  function startAssessment(
    projectId: ProjectId,
    signal: AbortSignal | undefined,
    skipUnchanged: boolean,
  ): Promise<AssessOutcome> {
    if (hasStopped() || signal?.aborted === true)
      return Promise.resolve(fail('Hazard assessment has stopped.'));
    const joined = running.get(projectId);
    if (joined !== undefined) return joined.promise;
    const stop = new AbortController();
    const onAbort = (): void => {
      stop.abort();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const started = look(projectId, stop.signal, skipUnchanged)
      .catch((error: unknown): AssessOutcome => {
        deps.logger.warn(
          { projectId, err: error instanceof Error ? error.message : String(error) },
          'hazards not assessed',
        );
        return fail("10db couldn't assess this project's hazards, so nothing changed.");
      })
      .finally(() => {
        signal?.removeEventListener('abort', onAbort);
        running.delete(projectId);
        if (!stopped && trailing.delete(projectId)) runScheduled(projectId, true);
      });
    running.set(projectId, { promise: started, stop });
    return started;
  }

  function runScheduled(projectId: ProjectId, skipUnchanged: boolean): void {
    void startAssessment(projectId, undefined, skipUnchanged).then((outcome) => {
      if (outcome.ok) deps.logger.info({ projectId, added: outcome.added }, 'hazards assessed');
    });
  }

  return {
    assess: (projectId, signal) => startAssessment(projectId, signal, false),
    schedule(projectId) {
      if (stopped) return;
      const pending = waiting.get(projectId);
      pending?.cancel();
      waiting.set(
        projectId,
        deps.clock.setTimeout(() => {
          waiting.delete(projectId);
          if (running.has(projectId)) trailing.add(projectId);
          else runScheduled(projectId, false);
        }, deps.scheduleMs ?? SCHEDULE_MS),
      );
    },
    stop() {
      stopped = true;
      for (const timer of waiting.values()) timer.cancel();
      waiting.clear();
      trailing.clear();
      for (const entry of running.values()) entry.stop.abort();
    },
  };
}
