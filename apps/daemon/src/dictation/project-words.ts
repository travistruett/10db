import type { ProjectId } from '@10db/contracts';
import {
  getProject,
  listAccountModels,
  listDecisions,
  listDoneTaskTitles,
  listOpenTaskTitles,
  listPrinciples,
  type DbReader,
} from '@10db/db';
import { storedModelNames } from '../catalogue';

const MAX_TERMS = 200;
const MAX_TERM_LENGTH = 40;
/** How many open and how many finished titles are read. */
const TITLES = 200;

/** A capital after the first letter, a digit, or a hyphen or dot, in a word that has a letter. */
const isName = (word: string): boolean => /\p{L}/u.test(word) && /.\p{Lu}|\p{N}|.[-.]./u.test(word);

const titleNames = (title: string): string[] =>
  title
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}.]+|[^\p{L}\p{N}+#]+$/gu, ''))
    .filter(isName);

/**
 * The words a person dictating about the project is likely to say, the most useful first: its name,
 * areas, knowledge tags, its account's models, and the names in its recent task titles.
 */
export function projectWords(db: DbReader, projectId: ProjectId): string[] {
  const project = getProject(db, projectId);
  const tags = [...listDecisions(db, { projectId }), ...listPrinciples(db, { projectId })].flatMap(
    (record) => [
      ...record.tags.parts.map((part) => part.slice(part.lastIndexOf('/') + 1)),
      ...record.tags.kinds,
    ],
  );
  const names = new Map(storedModelNames(db).map((m) => [m.id, m.name]));
  const models = listAccountModels(db, project.accountId).map((m) => names.get(m.model) ?? m.model);
  const titles = [
    ...listOpenTaskTitles(db, projectId, TITLES).titles,
    ...listDoneTaskTitles(db, projectId, TITLES),
  ].flatMap(titleNames);
  const terms = new Set(
    [project.name, ...project.areas.map((area) => area.name), ...tags, ...models, ...titles]
      .map((term) => term.trim())
      .filter((term) => term !== '' && term.length <= MAX_TERM_LENGTH),
  );
  return [...terms].slice(0, MAX_TERMS);
}
