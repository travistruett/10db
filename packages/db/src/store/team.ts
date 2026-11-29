import {
  ConflictError,
  EventType,
  mintId,
  NotFoundError,
  PersonaInput,
  PersonaPatch,
  SendMode,
  type PersonaDto,
  type PersonaId,
  type PersonDto,
  type PersonId,
  type PersonInput,
} from '@10db/contracts';
import { and, asc, eq, notInArray } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

/** The person running this app: every card nobody else owns goes to them (spec §7). */
export const BUILDER_HANDLE = 'me';

/** The name the builder has until they pick their Slack member in Settings › Sign-ins. */
export const SEED_BUILDER_NAME = 'You';

type PersonaRow = typeof schema.personas.$inferSelect;
const personaDto = (row: PersonaRow): PersonaDto => ({
  id: row.id,
  key: row.key,
  name: row.name,
  role: row.role,
  tools: row.tools,
  instructions: row.instructions,
  skills: row.skills,
  archived: row.archived,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

export function insertPersona(ctx: WriteContext, input: PersonaInput): PersonaDto {
  const config = PersonaInput.parse(input);
  if (findPersonaByKey(ctx.tx, config.key))
    throw new ConflictError(`A persona with the key "${config.key}" already exists`);
  const row = {
    id: mintId('Persona'),
    ...config,
    archived: false,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  ctx.tx.insert(schema.personas).values(row).run();
  ctx.emit({ type: EventType.PersonaSaved, entityType: 'persona', entityId: row.id });
  return personaDto(row);
}

/** Every save is an event; a changed prompt keeps its previous text there, as the prompt's history. */
export function patchPersona(ctx: WriteContext, id: PersonaId, patch: PersonaPatch): PersonaDto {
  const changes = PersonaPatch.parse(patch);
  const before = getPersona(ctx.tx, id);
  ctx.tx
    .update(schema.personas)
    .set({ ...changes, updatedAt: ctx.now })
    .where(eq(schema.personas.id, id))
    .run();
  const promptChanged =
    changes.instructions !== undefined && changes.instructions !== before.instructions;
  ctx.emit({
    type: EventType.PersonaSaved,
    entityType: 'persona',
    entityId: id,
    data: promptChanged ? { previousInstructions: before.instructions } : {},
  });
  return getPersona(ctx.tx, id);
}

export function getPersona(db: DbReader, id: PersonaId): PersonaDto {
  const row = db.select().from(schema.personas).where(eq(schema.personas.id, id)).get();
  if (!row) throw new NotFoundError('persona', id);
  return personaDto(row);
}

export function findPersonaByKey(db: DbReader, key: string): PersonaDto | undefined {
  const row = db.select().from(schema.personas).where(eq(schema.personas.key, key)).get();
  return row ? personaDto(row) : undefined;
}

export function listPersonas(
  db: DbReader,
  opts: { readonly includeArchived?: boolean } = {},
): PersonaDto[] {
  const rows = db.select().from(schema.personas).orderBy(asc(schema.personas.key)).all();
  return rows.filter((r) => opts.includeArchived === true || !r.archived).map(personaDto);
}

type PersonRow = typeof schema.people.$inferSelect;
type ContactRow = typeof schema.personContacts.$inferSelect;

const slackOf = (contacts: readonly ContactRow[]): PersonDto['slack'] =>
  contacts.map((c) => ({
    teamId: c.teamId,
    userId: c.userId,
    dmChannelId: c.dmChannelId,
    sendMode: c.sendMode,
    dailyLimit: c.dailyLimit,
  }));

const personDto = (row: PersonRow, contacts: readonly ContactRow[]): PersonDto => ({
  ...row,
  slack: slackOf(contacts),
});

/** Oldest first; ids are sortable by creation. */
const byAge = (a: ContactRow, b: ContactRow): number =>
  a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt);

function contactsOf(db: DbReader, personId: PersonId): ContactRow[] {
  return db
    .select()
    .from(schema.personContacts)
    .where(eq(schema.personContacts.personId, personId))
    .all()
    .sort(byAge);
}

function contactOf(db: DbReader, personId: PersonId, teamId: string): ContactRow | undefined {
  return db
    .select()
    .from(schema.personContacts)
    .where(
      and(eq(schema.personContacts.personId, personId), eq(schema.personContacts.teamId, teamId)),
    )
    .get();
}

/** Deletes the Slack contact of every person whose workspace is not in `teamIds`; returns how many went. */
export function deleteContactsOutsideWorkspaces(
  ctx: WriteContext,
  teamIds: readonly string[],
): number {
  const rows =
    teamIds.length === 0
      ? ctx.tx.delete(schema.personContacts).returning({ id: schema.personContacts.id })
      : ctx.tx
          .delete(schema.personContacts)
          .where(notInArray(schema.personContacts.teamId, [...teamIds]))
          .returning({ id: schema.personContacts.id });
  return rows.all().length;
}

/**
 * Writes the person's Slack contacts: a workspace left out is deleted, a new one inserted, and an
 * existing one keeps its row; a changed Slack user there forgets the DM channel and cursor.
 */
function writeContacts(ctx: WriteContext, personId: PersonId, list: PersonInput['slack']): void {
  const wanted = list ?? [];
  const teams = new Set(wanted.map((c) => c.teamId));
  for (const existing of contactsOf(ctx.tx, personId)) {
    if (!teams.has(existing.teamId))
      ctx.tx.delete(schema.personContacts).where(eq(schema.personContacts.id, existing.id)).run();
  }
  for (const slack of wanted) {
    const fields = {
      userId: slack.userId,
      sendMode: slack.sendMode ?? SendMode.Review,
      dailyLimit: slack.dailyLimit === undefined ? 10 : slack.dailyLimit,
      updatedAt: ctx.now,
    };
    const existing = contactOf(ctx.tx, personId, slack.teamId);
    if (!existing) {
      ctx.tx
        .insert(schema.personContacts)
        .values({
          id: mintId('PersonContact'),
          personId,
          teamId: slack.teamId,
          ...fields,
          createdAt: ctx.now,
        })
        .run();
      continue;
    }
    ctx.tx
      .update(schema.personContacts)
      .set(
        existing.userId === fields.userId
          ? fields
          : { ...fields, dmChannelId: null, dmCursor: null },
      )
      .where(eq(schema.personContacts.id, existing.id))
      .run();
  }
}

export function insertPerson(
  ctx: WriteContext,
  input: PersonInput & { readonly isBuilder?: boolean },
): PersonDto {
  if (findPersonByHandle(ctx.tx, input.handle))
    throw new ConflictError(`Someone already has the handle "${input.handle}"`);
  const row = {
    id: mintId('Person'),
    handle: input.handle,
    name: input.name,
    isBuilder: input.isBuilder ?? false,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  ctx.tx.insert(schema.people).values(row).run();
  writeContacts(ctx, row.id, input.slack);
  ctx.emit({ type: EventType.PersonSaved, entityType: 'person', entityId: row.id });
  return getPerson(ctx.tx, row.id);
}

/** Replaces a person's handle, name and Slack contact. The builder flag never changes. */
export function updatePerson(ctx: WriteContext, id: PersonId, input: PersonInput): PersonDto {
  const current = getPerson(ctx.tx, id);
  const taken = findPersonByHandle(ctx.tx, input.handle);
  if (taken && taken.id !== id)
    throw new ConflictError(`Someone already has the handle "${input.handle}"`);
  ctx.tx
    .update(schema.people)
    .set({ handle: input.handle, name: input.name, updatedAt: ctx.now })
    .where(eq(schema.people.id, id))
    .run();
  writeContacts(ctx, id, input.slack);
  ctx.emit({ type: EventType.PersonSaved, entityType: 'person', entityId: id });
  return { ...getPerson(ctx.tx, id), isBuilder: current.isBuilder };
}

/**
 * Removes a person with their team rows and Slack contact; a review link shared with them keeps its row
 * without them. The builder, a goal's owner, a person on a goal criterion and a person a route names stay:
 * the caller says which.
 */
export function removePerson(ctx: WriteContext, id: PersonId): void {
  const person = getPerson(ctx.tx, id);
  if (person.isBuilder) throw new ConflictError('The builder cannot be removed');
  const owns = ctx.tx
    .select({ id: schema.goals.id })
    .from(schema.goals)
    .where(eq(schema.goals.ownerId, id))
    .get();
  if (owns) throw new ConflictError(`${person.name} owns a goal`);
  const criterion = ctx.tx
    .select({ id: schema.goalCriteria.id })
    .from(schema.goalCriteria)
    .where(eq(schema.goalCriteria.personId, id))
    .get();
  if (criterion) throw new ConflictError(`${person.name} is on a goal criterion`);
  const route = ctx.tx
    .select({ id: schema.routingRules.id })
    .from(schema.routingRules)
    .where(eq(schema.routingRules.personId, id))
    .get();
  if (route) throw new ConflictError(`${person.name} is named by a route`);
  ctx.tx.delete(schema.teamMembers).where(eq(schema.teamMembers.personId, id)).run();
  ctx.tx.delete(schema.goalViews).where(eq(schema.goalViews.personId, id)).run();
  ctx.tx
    .update(schema.stakeholderSendPeople)
    .set({ personId: null })
    .where(eq(schema.stakeholderSendPeople.personId, id))
    .run();
  ctx.tx
    .update(schema.reviewLinks)
    .set({ stakeholderId: null, updatedAt: ctx.now })
    .where(eq(schema.reviewLinks.stakeholderId, id))
    .run();
  ctx.tx.delete(schema.personContacts).where(eq(schema.personContacts.personId, id)).run();
  ctx.tx.delete(schema.people).where(eq(schema.people.id, id)).run();
  ctx.emit({ type: EventType.PersonRemoved, entityType: 'person', entityId: id });
}

export function getPerson(db: DbReader, id: PersonId): PersonDto {
  const row = db.select().from(schema.people).where(eq(schema.people.id, id)).get();
  if (!row) throw new NotFoundError('person', id);
  return personDto(row, contactsOf(db, id));
}

export function findPersonByHandle(db: DbReader, handle: string): PersonDto | undefined {
  const row = db.select().from(schema.people).where(eq(schema.people.handle, handle)).get();
  return row && personDto(row, contactsOf(db, row.id));
}

export function listPeople(db: DbReader): PersonDto[] {
  const contacts = new Map<PersonId, ContactRow[]>();
  for (const c of db.select().from(schema.personContacts).all()) {
    const list = contacts.get(c.personId) ?? [];
    list.push(c);
    contacts.set(c.personId, list);
  }
  return db
    .select()
    .from(schema.people)
    .orderBy(asc(schema.people.handle))
    .all()
    .map((row) => personDto(row, (contacts.get(row.id) ?? []).sort(byAge)));
}

function requireContact(db: DbReader, personId: PersonId, teamId: string): ContactRow {
  const contact = contactOf(db, personId, teamId);
  if (!contact) throw new NotFoundError('Slack contact', personId);
  return contact;
}

function touchContact(
  ctx: WriteContext,
  personId: PersonId,
  teamId: string,
  set: Partial<typeof schema.personContacts.$inferInsert>,
): void {
  const contact = requireContact(ctx.tx, personId, teamId);
  ctx.tx
    .update(schema.personContacts)
    .set({ ...set, updatedAt: ctx.now })
    .where(eq(schema.personContacts.id, contact.id))
    .run();
  ctx.emit({ type: EventType.PersonSaved, entityType: 'person', entityId: personId });
}

/** The DM channel 10db learned for the person on the first send in a workspace. */
export function setDmChannel(
  ctx: WriteContext,
  personId: PersonId,
  teamId: string,
  channelId: string,
): void {
  touchContact(ctx, personId, teamId, { dmChannelId: channelId });
}

/** The newest `ts` of the person's DM in a workspace the reply watch has read; null before the first read. */
export function getDmCursor(db: DbReader, personId: PersonId, teamId: string): string | null {
  return requireContact(db, personId, teamId).dmCursor;
}

export function setDmCursor(
  ctx: WriteContext,
  personId: PersonId,
  teamId: string,
  ts: string,
): void {
  touchContact(ctx, personId, teamId, { dmCursor: ts });
}

/** Forgets the DM channel and cursor of every contact in a workspace; returns how many changed. */
export function clearTeamDmChannels(ctx: WriteContext, teamId: string): number {
  return ctx.tx
    .update(schema.personContacts)
    .set({ dmChannelId: null, dmCursor: null, updatedAt: ctx.now })
    .where(eq(schema.personContacts.teamId, teamId))
    .returning({ id: schema.personContacts.id })
    .all().length;
}
