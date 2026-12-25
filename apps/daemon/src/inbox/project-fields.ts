import { isDeepStrictEqual } from 'node:util';
import {
  ConflictError,
  HARNESS_LABEL,
  isProjectSetting,
  PROJECT_SETTING_LABELS,
  projectHarness,
  ProjectPatch,
  Provider,
  type AccountId,
  type ChangedField,
  type ProjectDto,
  type ProjectSetting,
  type UndoAction,
} from '@10db/contracts';
import { getAccountRow, namedThing, type DbReader } from '@10db/db';
import { z } from 'zod';

const Json = z.json();
type Json = z.infer<typeof Json>;

// What an agent changed in a project's settings: found by comparing the project before and after, told by the
// words Settings uses, and put back by Undo.

/** The most of one value a line shows, and how much of that comes before what sets it apart. */
const VALUE_SHOWN = 120;
const LEAD_SHOWN = 40;
/** Fields the store may change along with another: where new tasks land, and where they work. */
const FOLLOW: readonly ProjectSetting[] = ['landingBranch', 'workspaceMode'];

function harnessOn(db: DbReader, project: ProjectDto, account: AccountId | null): Provider | null {
  return account === null ? null : projectHarness(project, getAccountRow(db, account));
}

/** What the field holds, as it reads back from JSON. */
function valueOf(db: DbReader, project: ProjectDto, field: ProjectSetting): Json {
  const value =
    field === 'harness'
      ? harnessOn(db, project, project.accountId)
      : field === 'fallbackHarness'
        ? harnessOn(db, project, project.fallbackAccountId)
        : project[field];
  return Json.parse(JSON.parse(JSON.stringify(value)));
}

/** What a patch changed, by the fields it sent and those that follow them; a value sent as it was is none. */
export function changedFields(
  db: DbReader,
  before: ProjectDto,
  after: ProjectDto,
  sent: readonly string[],
): ChangedField[] {
  const fields = new Set([...sent.filter(isProjectSetting), ...FOLLOW]);
  return [...fields].flatMap((field) => {
    const was = valueOf(db, before, field);
    const set = valueOf(db, after, field);
    return isDeepStrictEqual(was, set) ? [] : [{ field, was, set }];
  });
}

/** How far two texts are the same from their start. */
function sameUntil(a: string, b: string): number {
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  return at;
}

/** A text cut to what a line shows of it, around where it parts from the ones it stands against. */
function cut(text: string, against: readonly string[]): string {
  if (text.length <= VALUE_SHOWN) return text;
  const parts = Math.max(0, ...against.map((other) => sameUntil(text, other)));
  // From its start while the difference is in view there.
  const from = parts <= VALUE_SHOWN - LEAD_SHOWN ? 0 : parts - LEAD_SHOWN;
  const until = from + VALUE_SHOWN;
  return `${from > 0 ? '…' : ''}${text.slice(from, until)}${until < text.length ? '…' : ''}`;
}

/** The old value and the new one, each cut where they differ. */
const fromTo = (was: string, now: string): string => `${cut(was, [now])} → ${cut(now, [was])}`;

/** What Settings calls a part of a setting, where its stored name says it otherwise. */
const PART_WORDS: Readonly<Record<string, string>> = { catchAll: 'catch-all', role: 'kind' };

/** A part's name in words. */
const partWords = (key: string): string =>
  Object.hasOwn(PART_WORDS, key)
    ? (PART_WORDS[key] ?? key)
    : key.replaceAll(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);

/** A stored value in words: a list's items, and an object's parts by name. */
function plain(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'none';
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(plain).join(', ') || 'none';
  if (typeof value !== 'object') return JSON.stringify(value);
  const parts = Object.entries(value).map(([key, part]) => `${partWords(key)} ${plain(part)}`);
  return parts.join(', ') || 'none';
}

const PERCENT: readonly ProjectSetting[] = ['handoffPct', 'nudgePct'];
const SHARE: readonly ProjectSetting[] = ['usageHandoffAt', 'autoCeilingShare'];
const CHOICE: readonly ProjectSetting[] = ['delivery', 'landing', 'workspaceMode', 'defaultRigor'];

function shown(db: DbReader, field: ProjectSetting, value: unknown): string {
  if (typeof value === 'number') {
    if (SHARE.includes(field)) return `${String(Math.round(value * 100))}%`;
    return PERCENT.includes(field) ? `${String(value)}%` : String(value);
  }
  if (typeof value !== 'string' || value === '') return plain(value);
  if (field === 'accountId' || field === 'fallbackAccountId')
    return namedThing(db, value)?.name ?? value;
  const harness = z.enum(Provider).safeParse(value);
  if ((field === 'harness' || field === 'fallbackHarness') && harness.success)
    return HARNESS_LABEL[harness.data];
  return CHOICE.includes(field) ? value.replaceAll('_', ' ') : value;
}

const Parts = z.record(z.string(), z.unknown());
const Globbed = z.looseObject({ name: z.string(), globs: z.array(z.string()) });

/** The parts that read differently, each with its old value and its new one. */
function partsChanged(
  was: Readonly<Record<string, unknown>>,
  now: Readonly<Record<string, unknown>>,
  called: (key: string) => string,
): string {
  const keys = [...new Set([...Object.keys(was), ...Object.keys(now)])];
  return keys
    .flatMap((key) => {
      // A switch that isn't stored is off.
      const absent = typeof (was[key] ?? now[key]) === 'boolean' ? false : null;
      const [before, after] = [plain(was[key] ?? absent), plain(now[key] ?? absent)];
      return before === after ? [] : [`${called(key)}: ${fromTo(before, after)}`];
    })
    .join('; ');
}

/** One item of a list: an area or a hazard by its name and files. */
function itemShown(item: unknown): string {
  const named = Globbed.safeParse(item);
  return named.success ? `${named.data.name} (${named.data.globs.join(', ')})` : plain(item);
}

/** What changed in a list: in an item that kept its name by its parts, else what went from it and what came. */
function listChange(was: readonly unknown[], set: readonly unknown[]): string {
  const without = (list: readonly unknown[], other: readonly unknown[]): unknown[] =>
    list.filter((item) => !other.some((each) => isDeepStrictEqual(item, each)));
  const named = (list: readonly unknown[], name: string) =>
    list.map((item) => Globbed.safeParse(item).data).find((item) => item?.name === name);
  const went = without(was, set);
  const came = without(set, was);
  const kept = went.flatMap((item) => {
    const before = Globbed.safeParse(item).data;
    const now = before === undefined ? undefined : named(came, before.name);
    return before === undefined || now === undefined ? [] : [{ before, now }];
  });
  const others = (list: readonly unknown[]): string[] =>
    list
      .filter((item) => {
        const { data } = Globbed.safeParse(item);
        return data === undefined || !kept.some(({ now }) => now.name === data.name);
      })
      .map(itemShown);
  const [gone, added] = [others(went), others(came)];
  const cutAll = (list: readonly string[], against: readonly string[]): string =>
    list.map((text) => cut(text, against)).join(', ');
  const parts = [
    ...kept.map(({ before, now }) =>
      partsChanged(before, now, (key) =>
        // Its files are what it is, so they need no name.
        key === 'globs' ? before.name : `${before.name} ${partWords(key)}`,
      ),
    ),
    ...(gone.length === 0 ? [] : [`removed ${cutAll(gone, added)}`]),
    ...(added.length === 0 ? [] : [`added ${cutAll(added, gone)}`]),
  ];
  const told = parts.filter((part) => part !== '').join('; ');
  return told || (kept.length > 0 ? 'written another way' : 'put in another order');
}

/** One changed field on a line: the old value and the new, or the parts of it that changed. */
export function changeShown(db: DbReader, { field, was, set }: ChangedField): string {
  const label = PROJECT_SETTING_LABELS[field];
  if (Array.isArray(was) && Array.isArray(set)) return `${label}: ${listChange(was, set)}`;
  const [before, now] = [Parts.safeParse(was), Parts.safeParse(set)];
  if (before.success && now.success)
    return `${label}: ${partsChanged(before.data, now.data, partWords) || 'written another way'}`;
  return `${label}: ${fromTo(shown(db, field, was), shown(db, field, set))}`;
}

type RestoreFields = Extract<UndoAction, { kind: 'restore_project_fields' }>;

/** Throws when a field no longer holds what the agent set: putting the old value back would undo a later change. */
export function refuseChangedSince(
  db: DbReader,
  project: ProjectDto,
  fields: readonly ChangedField[],
): void {
  const since = fields.flatMap(({ field, set }) => {
    const now = valueOf(db, project, field);
    return isDeepStrictEqual(now, set) ? [] : [PROJECT_SETTING_LABELS[field]];
  });
  if (since.length > 0)
    throw new ConflictError(`Nothing was put back. Changed since: ${since.join(', ')}`);
}

/** The patch that puts the fields back in the project as it is now. */
export function patchBack({ fields }: RestoreFields, project: ProjectDto): ProjectPatch {
  const back = new Map(fields.map(({ field, was }) => [field, was]));
  const pair = [
    ['harness', 'accountId'],
    ['fallbackHarness', 'fallbackAccountId'],
  ] as const;
  const moves = pair.some((names) => names.some((name) => back.has(name)));
  // A harness is saved with the account it runs on, and an account's change says which pair it saw.
  for (const [harness, account] of pair) {
    if (back.has(harness) && !back.has(account)) back.set(account, project[account]);
    // No account, no harness: putting the account back says it already.
    if (back.get(harness) === null) back.delete(harness);
  }
  const patch = ProjectPatch.safeParse({
    ...Object.fromEntries(back),
    ...(moves
      ? {
          expectedAccountId: project.accountId,
          expectedFallbackAccountId: project.fallbackAccountId,
        }
      : {}),
  });
  if (patch.success) return patch.data;
  const labels = fields.map(({ field }) => PROJECT_SETTING_LABELS[field]).join(', ');
  throw new ConflictError(`Settings no longer take the earlier value: ${labels}`);
}
