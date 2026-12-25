import {
  HttpsUrl,
  TopicEvery,
  TopicRhythm,
  type ResearchTopicDto,
  type ResearchTopicPatch,
} from '@10db/contracts';
import { useEffect, useState } from 'react';
import { usePatchTopic } from '../../daemon/radar-topic-queries';
import {
  patchBetween,
  rhythmFor,
  same,
  valuesOf,
  type BriefField,
  type BriefValues,
} from './brief-values';

/** How long a field the assistant changed stays outlined. */
const OUTLINE_MS = 2000;

/** Problems the form shows on a field: what Save Topic needs, or why the daemon refused a field. */
export type FormProblems = Partial<Record<BriefField, string>>;

const FIELDS: readonly BriefField[] = [
  'name',
  'objective',
  'projects',
  'measures',
  'reads',
  'exclusions',
  'sources',
  'rhythm',
  'accountId',
  'capTokens',
  'tellMe',
  'model',
  'effort',
];

/**
 * What the daemon will take of the values: a blank measure or an unfinished source belongs to the form alone, and
 * a rhythm that is not whole yet stays as the topic has it.
 */
function sendable(values: BriefValues, server: BriefValues): BriefValues {
  return {
    ...values,
    name: values.name.trim(),
    objective: values.objective.trim(),
    measures: values.measures.map((m) => m.trim()).filter((m) => m !== ''),
    sources: values.sources.flatMap((row) => {
      const url = HttpsUrl.safeParse(row.url.trim());
      return url.success ? [{ url: url.data, kind: row.kind }] : [];
    }),
    rhythm: rhythmProblem(values.rhythm) === null ? values.rhythm : server.rhythm,
  };
}

/**
 * Whether `sendable` sends a field's value whole. A rhythm that is not finished, a blank measure and an
 * unfinished source stay with the form, so their edit is never spent.
 */
function whole<K extends BriefField>(
  field: K,
  value: BriefValues[K],
  server: BriefValues,
): boolean {
  const typed: BriefValues = { ...server, [field]: value };
  if (field === 'rhythm') return rhythmProblem(typed.rhythm) === null;
  const sent = sendable(typed, server);
  return (
    sent.measures.length === typed.measures.length && sent.sources.length === typed.sources.length
  );
}

function without(edits: Partial<BriefValues>, drop: readonly BriefField[]): Partial<BriefValues> {
  const rest: Partial<BriefValues> = {};
  for (const field of FIELDS)
    if (field in edits && !drop.includes(field)) Object.assign(rest, { [field]: edits[field] });
  return rest;
}

/** Whether a rhythm is whole enough to send (a release names what it watches). */
function rhythmProblem(rhythm: BriefValues['rhythm']): string | null {
  if (rhythm === null) return 'Pick when it runs.';
  const parsed = TopicRhythm.safeParse(rhythm);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Check the schedule.');
}

export function problemsOf(values: BriefValues): FormProblems {
  const problems: { -readonly [K in keyof FormProblems]: FormProblems[K] } = {};
  if (values.name.trim() === '') problems.name = 'Name the topic.';
  if (values.objective.trim() === '') problems.objective = 'Say what you want to stay on top of.';
  const rhythm = rhythmProblem(values.rhythm);
  if (rhythm !== null) problems.rhythm = rhythm;
  return problems;
}

export interface TopicForm {
  readonly values: BriefValues;
  /** Fields whose value came from the server (the assistant) while the builder was not editing them. */
  readonly changed: ReadonlySet<BriefField>;
  /** Fields holding a value the topic does not. */
  readonly unsaved: readonly BriefField[];
  readonly problems: FormProblems;
  /** A line for the bar when any field has a problem; each says its own reason. */
  readonly error: string | null;
  readonly saving: boolean;
  /** Sets a field; `commit` also saves it now (a draft's selects and toggles). */
  readonly update: <K extends BriefField>(
    field: K,
    value: BriefValues[K],
    commit?: boolean,
  ) => void;
  /** A field was left: a draft saves it. */
  readonly leave: (field: BriefField) => void;
  /** Sends what is unsent, waits for every patch, and says whether all of them landed. */
  readonly flush: () => Promise<boolean>;
  /** Checks what Save Topic needs, showing each problem on its field; true when there are none. */
  readonly check: () => boolean;
  /** One PATCH of everything unsaved (a saved topic's Save Changes); whether it landed. */
  readonly saveAll: () => Promise<boolean>;
  /** Drops the builder's edits. */
  readonly reset: () => void;
}

/** Bookkeeping the handlers share across renders: the patch queue, what was last sent per field, the newest value of
 * each edited field (a blur can arrive before a render with the value its change just set) and whether a patch failed. */
class FormWork {
  private tail: Promise<unknown> = Promise.resolve();
  private readonly sent = new Map<BriefField, string>();
  private readonly newest: Partial<BriefValues> = {};
  private readonly failed = new Set<BriefField>();
  private readonly landed = new Set<BriefField>();
  /** The newest patch queued or in flight for each field. */
  private readonly onTheWay = new Map<BriefField, ResearchTopicPatch>();

  /** What the topic will hold once every queued patch lands. */
  expected(server: BriefValues): BriefValues {
    const next = { ...server };
    for (const [field, patch] of this.onTheWay)
      Object.assign(next, { [field]: patch[field as keyof ResearchTopicPatch] });
    return next;
  }

  /** `patch` is queued for these fields. */
  sending(fields: readonly BriefField[], patch: ResearchTopicPatch): void {
    for (const field of fields) this.onTheWay.set(field, patch);
  }

  /** `patch` landed or was refused: nothing of it is on its way. */
  done(fields: readonly BriefField[], patch: ResearchTopicPatch): void {
    for (const field of fields) if (this.onTheWay.get(field) === patch) this.onTheWay.delete(field);
  }

  /** Runs `job` after every job queued before it. */
  queue(job: () => Promise<void>): Promise<unknown> {
    this.tail = this.tail.then(job);
    return this.tail;
  }

  idle(): Promise<unknown> {
    return this.tail;
  }

  /** Records that `key` is the value being sent for `field`; false when it already was. */
  claim(field: BriefField, key: string): boolean {
    if (this.sent.get(field) === key) return false;
    this.sent.set(field, key);
    return true;
  }

  release(field: BriefField): void {
    this.sent.delete(field);
  }

  remember(field: BriefField, value: Partial<BriefValues>): void {
    Object.assign(this.newest, { [field]: value[field] });
  }

  recall(field: BriefField): Partial<BriefValues>[BriefField] {
    return this.newest[field];
  }

  has(field: BriefField): boolean {
    return field in this.newest;
  }

  /** `value` was saved or spent: a blur has nothing left to send, unless a newer value was remembered since. */
  settle(field: BriefField, value: Partial<BriefValues>[BriefField]): void {
    if (this.newest[field] === value) Reflect.deleteProperty(this.newest, field);
  }

  forget(): void {
    for (const key of Object.keys(this.newest)) Reflect.deleteProperty(this.newest, key);
  }

  /** A patch for these fields was refused. */
  refused(fields: readonly BriefField[]): void {
    for (const field of fields) this.failed.add(field);
  }

  /** A patch for these fields landed: they are saved, and may be sent again if the server later moves off them. */
  saved(fields: readonly BriefField[]): void {
    for (const field of fields) {
      this.failed.delete(field);
      this.landed.add(field);
      this.sent.delete(field);
    }
  }

  /** The builder changed the field: an earlier refusal no longer stands, and a trimmed match is no longer spent. */
  edited(field: BriefField): void {
    this.failed.delete(field);
    this.landed.delete(field);
  }

  hasLanded(field: BriefField): boolean {
    return this.landed.has(field);
  }

  /** Whether a patch for a field is still refused. */
  anyRefused(): boolean {
    return this.failed.size > 0;
  }
}

/** What the form would send for one field: the value as the daemon would hold it. */
function normalised<K extends BriefField>(
  field: K,
  value: BriefValues[K],
  server: BriefValues,
): BriefValues[K] {
  return sendable({ ...server, [field]: value }, server)[field];
}

/**
 * The state of a topic's form: the builder's edits over the server's values. A field the builder has edited keeps
 * their value; any other takes what the server sends, and is outlined for a moment when it changed. A draft saves
 * each field as it is committed; a saved topic saves every change at once. Patches go one at a time, so an older
 * value never lands after a newer one.
 */
export function useTopicForm(topic: ResearchTopicDto, draft: boolean): TopicForm {
  const server = valuesOf(topic);
  const patch = usePatchTopic(topic.id);
  const [edits, setEdits] = useState<Partial<BriefValues>>({});
  const [seen, setSeen] = useState(server);
  const [changed, setChanged] = useState<ReadonlySet<BriefField>>(new Set());
  const [problems, setProblems] = useState<FormProblems>({});
  // Mutable bookkeeping the handlers share: the patch queue, what was last sent per field, the newest value of each
  // edited field (a blur can arrive before a render with the value its change just set) and failures not yet shown.
  const [work] = useState(() => new FormWork());

  const merged: BriefValues = { ...server, ...edits };
  // A draft with no rhythm shows (and saves) the default one the schedule's controls are drawn with.
  const values: BriefValues =
    merged.rhythm === null ? { ...merged, rhythm: rhythmFor(TopicEvery.Weekly, null) } : merged;

  // The server moved: the builder's edits that it now holds are spent, and a field the builder is not editing
  // whose new value is not what is already shown is the assistant's.
  if (!same(seen, server)) {
    // What was on screen before this update: the old server values under the builder's edits.
    const before: BriefValues = { ...seen, ...edits };
    const shown =
      before.rhythm === null ? { ...before, rhythm: rhythmFor(TopicEvery.Weekly, null) } : before;
    const taken = FIELDS.filter(
      (k) => !same(seen[k], server[k]) && !(k in edits) && !same(server[k], shown[k]),
    );
    setSeen(server);
    // An edit is spent when the server holds it exactly, or, once its own patch landed, as the daemon trimmed it.
    setEdits(
      without(
        edits,
        FIELDS.filter(
          (k) =>
            k in edits &&
            (same(edits[k], server[k]) ||
              (work.hasLanded(k) &&
                whole(k, values[k], server) &&
                same(normalised(k, values[k], server), server[k]))),
        ),
      ),
    );
    if (taken.length > 0) setChanged(new Set(taken));
  }
  useEffect(() => {
    if (changed.size === 0) return undefined;
    const timer = setTimeout(() => {
      setChanged(new Set());
    }, OUTLINE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [changed]);

  const unsaved = FIELDS.filter((k) => !same(normalised(k, values[k], server), server[k]));

  /** Queues one patch behind the others; a refusal is shown on the fields it named. */
  const send = (next: ResearchTopicPatch): Promise<unknown> => {
    const fields = Object.keys(next);
    const sentFields = FIELDS.filter((f) => fields.includes(f));
    const held = sentFields.map((field) => [field, work.recall(field)] as const);
    work.sending(sentFields, next);
    return work.queue(async () => {
      try {
        await patch.mutateAsync(next);
        work.done(sentFields, next);
        work.saved(sentFields);
        for (const [field, value] of held) work.settle(field, value);
        setProblems((now) =>
          Object.fromEntries(Object.entries(now).filter(([k]) => !fields.includes(k))),
        );
      } catch (error) {
        work.done(sentFields, next);
        work.refused(sentFields);
        for (const field of sentFields) work.release(field);
        const message = error instanceof Error ? error.message : String(error);
        setProblems((now) => ({
          ...now,
          ...Object.fromEntries(fields.map((k) => [k, message])),
        }));
      }
    });
  };
  const commitField = <K extends BriefField>(field: K, value: BriefValues[K]): void => {
    const clean = normalised(field, value, server);
    // A value that is not whole and would send nothing stays in the form, to be finished.
    const isWhole = whole(field, value, server);
    if (!isWhole && same(clean, server[field])) return;
    // Enter and then the blur it causes name the same value once.
    if (!work.claim(field, JSON.stringify(clean))) return;
    // An edit the daemon would hold as it already is (trailing whitespace) is spent at once, so the assistant's
    // later write to the field shows and Save Topic never writes the old text back. A field with a patch on its
    // way will not stay as it is, so a change back to the topic's value is sent like any other. A value that
    // only matches one on its way is kept: that patch may be refused.
    const held = work.expected(server);
    if (same(clean, held[field])) {
      if (same(clean, server[field])) {
        setEdits((now) => without(now, [field]));
        work.settle(field, value);
      }
      return;
    }
    const next = patchBetween(held, { ...held, [field]: clean });
    if (Object.keys(next).length === 0) return;
    void send(next);
  };
  const flush = async (): Promise<boolean> => {
    await work.idle();
    const next = patchBetween(server, sendable(values, server));
    if (Object.keys(next).length > 0) await send(next);
    return !work.anyRefused();
  };

  return {
    values,
    changed,
    unsaved,
    problems,
    error: Object.keys(problems).length > 0 ? 'Fix the fields marked in red.' : null,
    saving: patch.isPending,
    update: (field, value, commit = false) => {
      setEdits((now) => ({ ...now, [field]: value }));
      work.remember(field, { [field]: value });
      work.edited(field);
      setProblems((now) => Object.fromEntries(Object.entries(now).filter(([k]) => k !== field)));
      if (draft && commit) commitField(field, value);
    },
    leave: (field) => {
      if (draft && work.has(field)) commitField(field, work.recall(field) ?? values[field]);
    },
    flush,
    check: () => {
      const found = problemsOf(values);
      setProblems(found);
      return Object.keys(found).length === 0;
    },
    saveAll: async () => {
      const ok = await flush();
      return ok;
    },
    reset: () => {
      setEdits({});
      setProblems({});
      work.forget();
    },
  };
}
