import {
  type ActionDto,
  type ActionListDto,
  type ActionListItem,
  type ActionWho,
  JsonSchema,
  NotFoundError,
} from '@10db/contracts';
import { z } from 'zod';
import { type Action, Who } from './action';
import { ACTIONS } from './table';

interface Listed {
  readonly route: string;
  readonly action: Action;
  readonly who: ActionWho;
}

/** Every action a caller can be told of: how the window works inside is none. */
const LISTED: readonly Listed[] = Object.entries(ACTIONS).flatMap(([route, action]) =>
  action.who === Who.Window ? [] : [{ route, action, who: action.who }],
);

const readsOnly = (route: string): boolean => route.startsWith('GET ');

const itemOf = ({ route, action, who }: Listed): ActionListItem => ({
  name: action.name,
  says: action.says,
  who,
  reads: readsOnly(route),
  because: action.because ?? null,
});

/** The schema of what a caller sends, before any transform. What JSON can't say (a file) is left open. */
const inputSchema = (schema: z.ZodType): JsonSchema =>
  JsonSchema.parse(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }));

/** The actions whose name or line holds every word of `words`, in the table's order; all of them for none. */
export function listActions(words: string): ActionListDto {
  const wanted = words
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '');
  return {
    format: 1,
    actions: LISTED.filter(({ action }) => {
      const text = `${action.name} ${action.says}`.toLowerCase();
      return wanted.every((word) => text.includes(word));
    }).map(itemOf),
  };
}

/** One action, with what a caller needs to send it. Throws NotFoundError for a name the table lacks. */
export function getAction(name: string): ActionDto {
  const listed = LISTED.find(({ action }) => action.name === name);
  if (listed === undefined) throw new NotFoundError('action', name);
  const { route, action } = listed;
  const [method = '', path = ''] = route.split(' ');
  const { body } = action;
  return {
    ...itemOf(listed),
    method,
    path,
    params: [...path.matchAll(/:(\w+)/g)].map(([, param = '']) => param),
    yours: action.yours ?? null,
    dryRun: action.dryRun === true,
    trims: action.trims ?? null,
    body:
      body === undefined
        ? null
        : body.kind === 'file'
          ? { kind: body.kind, schema: null, files: [] }
          : { kind: body.kind, schema: inputSchema(body.schema), files: [...(body.files ?? [])] },
    query: action.query === undefined ? null : inputSchema(action.query),
  };
}
