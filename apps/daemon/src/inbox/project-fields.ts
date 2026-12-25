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

/** The most of one value a line shows. */
const VALUE_SHOWN = 120;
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

const short = (text: string): string =>
  text.length <= VALUE_SHOWN ? text : `${text.slice(0, VALUE_SHOWN - 1)}…`;

const PERCENT: readonly ProjectSetting[] = ['handoffPct', 'nudgePct'];
const SHARE: readonly ProjectSetting[] = ['usageHandoffAt', 'autoCeilingShare'];
const CHOICE: readonly ProjectSetting[] = ['delivery', 'landing', 'workspaceMode', 'defaultRigor'];

function shown(db: DbReader, field: ProjectSetting, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'none';
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value === 'number') {
    if (SHARE.includes(field)) return `${String(Math.round(value * 100))}%`;
    return PERCENT.includes(field) ? `${String(value)}%` : String(value);
  }
  if (typeof value !== 'string') return short(JSON.stringify(value));
  if (field === 'accountId' || field === 'fallbackAccountId')
    return namedThing(db, value)?.name ?? value;
  const harness = z.enum(Provider).safeParse(value);
  if ((field === 'harness' || field === 'fallbackHarness') && harness.success)
    return HARNESS_LABEL[harness.data];
  return short(CHOICE.includes(field) ? value.replaceAll('_', ' ') : value);
}

const Globbed = z.looseObject({ name: z.string(), globs: z.array(z.string()) });

/** One item of a list: an area or a hazard by its name and files. */
function itemShown(item: unknown): string {
  if (typeof item === 'string') return short(item);
  const named = Globbed.safeParse(item);
  return short(
    named.success ? `${named.data.name} (${named.data.globs.join(', ')})` : JSON.stringify(item),
  );
}

const listed = (value: unknown): string => {
  const shown = Array.isArray(value) ? value.map(itemShown).join(', ') : itemShown(value ?? '');
  return shown === '' ? 'none' : shown;
};

/** What changed in an item that kept its name: its files as they are, anything else by what it is. */
function itemChange(was: z.infer<typeof Globbed>, now: z.infer<typeof Globbed>): string {
  const keys = [...new Set([...Object.keys(was), ...Object.keys(now)])];
  return keys
    .filter((key) => !isDeepStrictEqual(was[key], now[key]))
    .map((key) => {
      const what = key === 'globs' ? was.name : `${was.name} ${key}`;
      return `${what}: ${listed(was[key])} → ${listed(now[key])}`;
    })
    .join('; ');
}

/** One changed field on a line: the old value and the new, or what changed in a list, went from it and came. */
export function changeShown(db: DbReader, { field, was, set }: ChangedField): string {
  const label = PROJECT_SETTING_LABELS[field];
  if (!Array.isArray(was) || !Array.isArray(set))
    return `${label}: ${shown(db, field, was)} → ${shown(db, field, set)}`;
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
  const others = (list: readonly unknown[]): string =>
    list
      .filter((item) => {
        const { data } = Globbed.safeParse(item);
        return data === undefined || !kept.some(({ now }) => now.name === data.name);
      })
      .map(itemShown)
      .join(', ');
  const [gone, added] = [others(went), others(came)];
  const parts = [
    ...kept.map(({ before, now }) => itemChange(before, now)),
    ...(gone === '' ? [] : [`removed ${gone}`]),
    ...(added === '' ? [] : [`added ${added}`]),
  ];
  return `${label}: ${parts.join('; ') || 'put in another order'}`;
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
