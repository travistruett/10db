import { randomUUID } from 'node:crypto';
import {
  NoticeDecider,
  PROJECT_SETTING_LABELS,
  type ProjectDto,
  type NoticeDecision,
  type ProjectId,
} from '@10db/contracts';
import { getProject, namedThing, type NamedThing } from '@10db/db';
import { z } from 'zod';
import type { AgentCall, ApiServices } from '../api';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { postNotice, type NoticeInput } from './notice';
import { changedFields, changeShown } from './project-fields';

// What an agent changes over the API leaves one line in Activity: what it did, what that touched by name, the tool
// the agent says it runs in, and for a project's settings the old values, with Undo.

/** How many things one line names, and how much of each name. */
const NAMES_MAX = 20;
const NAME_SHOWN = 200;
/** The longest change a line holds whole; a longer one is told in the body. */
const LINE_SHOWN = 160;
/** How many values of a body are looked through for the things it names. */
const VALUES_READ = 2000;

/** What a path holds that is a name already, by the parameter's name. */
const NAMES_ITSELF: ReadonlySet<string> = new Set(['host', 'suiteKey']);

/** For what Activity has no way to take back. */
const LASTING: NoticeDecision['undo'] = {
  state: 'final',
  reason: "Activity puts back only a project's settings",
};
/** A split renames its area in every open task too, which putting the areas back would not. */
const SPLIT: NoticeDecision['undo'] = {
  state: 'final',
  reason: 'it split an area, which open tasks now name by its parts',
};

const Made = z.object({ id: z.string() });

/** The text values of a JSON body, up to a bound. */
function textsIn(body: unknown): string[] {
  const texts: string[] = [];
  const left: unknown[] = [body];
  for (let read = 0; left.length > 0 && read < VALUES_READ; read += 1) {
    const value = left.shift();
    if (typeof value === 'string') texts.push(value);
    else if (typeof value === 'object' && value !== null)
      left.push(...Object.values<unknown>({ ...value }));
  }
  return texts;
}

const lowerFirst = (text: string): string => `${text.slice(0, 1).toLowerCase()}${text.slice(1)}`;
const oneLine = (text: string): string => text.replaceAll(/\s+/g, ' ').trim().slice(0, NAME_SHOWN);

/** Has Activity say what each agent's change did, once it has gone through. A line that fails is only logged. */
export function createAgentChanges(deps: {
  readonly state: StateStore;
  readonly log: Logger;
}): ApiServices['tellAgentChange'] {
  const { db } = deps.state;

  function thing(id: string): NamedThing[] {
    const found = namedThing(db, id);
    if (found === null) return [];
    // A task's file knows its task, and the task its project.
    const task =
      found.projectId === null && found.taskId !== null ? namedThing(db, found.taskId) : null;
    return [{ ...found, projectId: found.projectId ?? task?.projectId ?? null }];
  }

  /** Where a line is filed: an archived project's page is never read, and a task that is gone opens nothing. */
  function placeOf(things: readonly NamedThing[]): Pick<NoticeInput, 'projectId' | 'taskId'> {
    const within =
      things.find((each) => each.taskId !== null) ?? things.find((each) => each.projectId !== null);
    const projectId = within?.projectId ?? null;
    if (projectId === null || getProject(db, projectId).archivedAt !== null)
      return { projectId: null, taskId: null };
    const taskId = within?.taskId ?? null;
    return { projectId, taskId: taskId !== null && namedThing(db, taskId) ? taskId : null };
  }

  function changeNotice(
    { action, says, client }: AgentCall,
    named: readonly NamedThing[],
    { body, answer }: { readonly body: unknown; readonly answer: unknown },
  ): NoticeInput {
    const isProject = (each: NamedThing) => each.id === each.projectId;
    const shown = ({ id, name }: NamedThing): string => {
      const now = namedThing(db, id)?.name ?? name;
      return now === name ? oneLine(name) : `${oneLine(name)} → ${oneLine(now)}`;
    };
    const made = Made.safeParse(answer);
    let things = [...named, ...(made.success ? thing(made.data.id) : [])];
    // Only a project so far: what the change touched may be in the body.
    if (things.every(isProject)) things = [...things, ...textsIn(body).flatMap(thing)];
    const place = placeOf(things);
    const names = things
      .filter((each) => !isProject(each) || each.projectId !== place.projectId)
      .map(shown);
    const told = [...new Set(names.length > 0 ? names : things.map(shown))];
    return {
      ...place,
      key: `agent:${client ?? ''}:${action}`,
      tone: 'info',
      line: `An agent: ${lowerFirst(says)}`,
      body: [
        ...told.slice(0, NAMES_MAX),
        ...(told.length > NAMES_MAX ? [`and ${String(told.length - NAMES_MAX)} more`] : []),
      ].join('\n'),
      decision: { by: NoticeDecider.Agent, client, undo: LASTING },
    };
  }

  /** Null when the patch changed nothing. */
  function settingsNotice(
    before: ProjectDto,
    { client }: AgentCall,
    body: unknown,
  ): NoticeInput | null {
    const sent = typeof body === 'object' && body !== null ? Object.keys(body) : [];
    const fields = changedFields(db, before, getProject(db, before.id), sent);
    const [first, ...more] = fields;
    if (first === undefined) return null;
    const lines = fields.map((field) => changeShown(db, field));
    const [only = ''] = lines;
    // A line that says it all needs no body.
    const whole = more.length === 0 && only.length <= LINE_SHOWN;
    const one = whole ? only : PROJECT_SETTING_LABELS[first.field];
    const undo: NoticeDecision['undo'] = sent.includes('areaSplits')
      ? SPLIT
      : {
          state: 'undoable',
          action: { kind: 'restore_project_fields', projectId: before.id, fields },
        };
    return {
      projectId: before.id,
      taskId: null,
      // Never folded into another: each has its own values and its own Undo.
      key: `agent-settings:${randomUUID()}`,
      tone: 'info',
      line: `An agent changed ${more.length === 0 ? one : `${String(fields.length)} settings`}`,
      body: whole ? '' : lines.join('\n'),
      decision: { by: NoticeDecider.Agent, client, undo },
    };
  }

  const settingsOf = (id: ProjectId | null): ProjectDto | null =>
    id === null ? null : getProject(db, id);

  /** The answer, or null when it can't be had: the agent's change goes on either way. */
  function tried<T>(call: AgentCall, read: () => T): T | null {
    try {
      return read();
    } catch (error) {
      deps.log.warn(
        { err: error, action: call.action },
        'Activity could not say what an agent changed',
      );
      return null;
    }
  }

  return (call) => {
    // Read before the change: what it touches may be gone after it.
    const before = tried(call, () => ({
      settings: settingsOf(call.settingsOf),
      named: Object.entries(call.params).flatMap(([param, value]) =>
        NAMES_ITSELF.has(param)
          ? [{ id: value, name: value, projectId: null, taskId: null }]
          : thing(value),
      ),
    }));
    return (sent) => {
      if (before === null) return;
      tried(call, () => {
        const notice =
          before.settings === null
            ? changeNotice(call, before.named, sent)
            : settingsNotice(before.settings, call, sent.body);
        if (notice === null) return;
        deps.state.write((ctx) => {
          postNotice(ctx, notice);
        });
      });
    };
  };
}
