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
  valuesOf,
  type BriefField,
  type BriefValues,
} from './brief-values';

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** How long a field the assistant changed stays outlined. */
const OUTLINE_MS = 2000;

/** A topic form's fields that Save Topic refuses to leave empty. */
export type FormProblems = Partial<Record<'name' | 'objective' | 'projects' | 'rhythm', string>>;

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
];

/**
 * What the daemon will take of the values: a blank measure or an unfinished source belongs to the form alone, and
 * a rhythm that is not whole yet stays as the topic has it.
 */
function sendable(values: BriefValues, server: BriefValues): BriefValues {
  return {
    ...values,
    measures: values.measures.map((m) => m.trim()).filter((m) => m !== ''),
    sources: values.sources.flatMap((row) => {
      const url = HttpsUrl.safeParse(row.url.trim());
      return url.success ? [{ url: url.data, kind: row.kind }] : [];
    }),
    rhythm: rhythmProblem(values.rhythm) === null ? values.rhythm : server.rhythm,
  };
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
  readonly error: string | null;
  /** When the topic's last patch landed. */
  readonly savedAt: Date | null;
  readonly saving: boolean;
  /** Sets a field; `commit` also saves it now (a draft's selects and toggles). */
  readonly update: <K extends BriefField>(
    field: K,
    value: BriefValues[K],
    commit?: boolean,
  ) => void;
  /** A field was left: a draft saves it. */
  readonly leave: (field: BriefField) => void;
  /** Resolves once every patch sent so far has landed. */
  readonly settled: () => Promise<void>;
  /** Checks what Save Topic needs, showing each problem on its field; true when there are none. */
  readonly check: () => boolean;
  /** One PATCH of everything unsaved (a saved topic's Save Changes). */
  readonly saveAll: () => Promise<unknown>;
  /** Drops the builder's edits. */
  readonly reset: () => void;
}

/**
 * The state of a topic's form: the builder's edits over the server's values. A field the builder has edited keeps
 * their value; any other takes what the server sends, and is outlined for a moment when it changed. A draft saves
 * each field as it is committed; a saved topic saves every change at once.
 */
export function useTopicForm(topic: ResearchTopicDto, draft: boolean): TopicForm {
  const server = valuesOf(topic);
  const patch = usePatchTopic(topic.id);
  const [edits, setEdits] = useState<Partial<BriefValues>>({});
  const [seen, setSeen] = useState(server);
  const [changed, setChanged] = useState<ReadonlySet<BriefField>>(new Set());
  const [problems, setProblems] = useState<FormProblems>({});
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [inflight] = useState(() => new Set<Promise<unknown>>());

  // The server moved: the builder's edits that it now matches are spent, and a field the builder is not editing
  // that it changed is the assistant's.
  if (!same(seen, server)) {
    const taken = FIELDS.filter((k) => !same(seen[k], server[k]) && !(k in edits));
    setSeen(server);
    setEdits(
      without(
        edits,
        FIELDS.filter((k) => k in edits && same(edits[k], server[k])),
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

  const merged: BriefValues = { ...server, ...edits };
  // A draft with no rhythm shows (and saves) the default one the schedule's controls are drawn with.
  const values: BriefValues =
    merged.rhythm === null ? { ...merged, rhythm: rhythmFor(TopicEvery.Weekly, null) } : merged;
  const unsaved = FIELDS.filter((k) => !same(values[k], server[k]));

  const send = (next: ResearchTopicPatch): Promise<unknown> => {
    const sent = patch.mutateAsync(next).then(
      () => {
        setSavedAt(new Date());
      },
      () => undefined,
    );
    inflight.add(sent);
    void sent.finally(() => {
      inflight.delete(sent);
    });
    return sent;
  };
  const commitField = <K extends BriefField>(field: K, value: BriefValues[K]): void => {
    const next = patchBetween(server, sendable({ ...server, [field]: value }, server));
    if (Object.keys(next).length > 0) void send(next);
  };

  return {
    values,
    changed,
    unsaved,
    problems,
    error: patch.error?.message ?? null,
    savedAt,
    saving: patch.isPending,
    update: (field, value, commit = false) => {
      setEdits((now) => ({ ...now, [field]: value }));
      setProblems((now) => Object.fromEntries(Object.entries(now).filter(([k]) => k !== field)));
      if (draft && commit) commitField(field, value);
    },
    leave: (field) => {
      if (draft && field in edits) commitField(field, values[field]);
    },
    settled: async () => {
      await Promise.all([...inflight]);
    },
    check: () => {
      const found = problemsOf(values);
      setProblems(found);
      return Object.keys(found).length === 0;
    },
    saveAll: () => {
      const next = patchBetween(server, sendable(values, server));
      return Object.keys(next).length === 0 ? Promise.resolve() : send(next);
    },
    reset: () => {
      setEdits({});
      setProblems({});
    },
  };
}
