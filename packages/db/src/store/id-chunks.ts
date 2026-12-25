/** Ids per read, so no read binds more variables than SQLite allows. */
const IDS_PER_READ = 500;

export function* chunks<T>(ids: readonly T[]): Generator<T[]> {
  for (let from = 0; from < ids.length; from += IDS_PER_READ)
    yield ids.slice(from, from + IDS_PER_READ);
}
