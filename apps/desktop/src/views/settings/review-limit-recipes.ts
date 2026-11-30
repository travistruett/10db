/** One command the builder pastes into a field of Settings › App Preview › Review Builds. */
export interface RecipeBlock {
  /** Where it goes, in a line above the block. */
  readonly where: string;
  readonly code: string;
}

export interface Recipe {
  readonly key: string;
  readonly title: string;
  readonly line: string;
  /** Each command is its own block, with its own Copy: a Start Command and its Teardown Command are two. */
  readonly blocks: readonly RecipeBlock[];
  /** What to know before relying on it. */
  readonly catch?: string;
}

/**
 * Ways to keep a reviewer's copy off the builder's own data, for Ways to limit this. Static text: no daemon
 * route reads it. Each was run once under the gate's sandbox (loopback on, no hosts) against a local Postgres 17
 * and a small Node app. Postgres is reached at 127.0.0.1: the sandbox refuses its Unix socket ("Operation not
 * permitted"). `app_dev`, `~/code/app/dev.db` and `dev-login` stand for the builder's own names.
 */
export const RECIPES: readonly Recipe[] = [
  {
    key: 'copy',
    title: "Give the reviewer's copy its own database",
    line: 'Copies your dev database once for each version the reviewer sees. What they change stays in the copy, and Teardown deletes it. This one is for Postgres.',
    catch:
      'Put your own database name where app_dev is. It reaches Postgres at 127.0.0.1 on its usual port (add -p for another); the Unix socket is refused in the sandbox, so leave -h in.',
    blocks: [
      {
        where: 'Start Command',
        code: 'DB="review_${TENDB_GUEST_ID}_${TENDB_REVIEW_GENERATION}"\ncreatedb -h 127.0.0.1 "$DB" 2>/dev/null && pg_dump -h 127.0.0.1 app_dev | psql -q -h 127.0.0.1 "$DB"\nDATABASE_URL="postgres://127.0.0.1/$DB" pnpm start',
      },
      {
        where: 'Teardown Command',
        code: 'dropdb -h 127.0.0.1 --if-exists "review_${TENDB_GUEST_ID}_${TENDB_REVIEW_GENERATION}"',
      },
    ],
  },
  {
    key: 'sqlite',
    title: 'The same with SQLite',
    line: "The copy lives in the review's own folder, so it goes away with it. No Teardown Command is needed.",
    blocks: [
      {
        where: 'Add to the end of the Build Command',
        code: '[ -f review.db ] || cp ~/code/app/dev.db review.db',
      },
      {
        where: 'Start Command',
        code: 'DATABASE_URL="file:./review.db" pnpm start',
      },
    ],
    catch:
      "The Start Command can't read your home folder, so the copy is made by the Build Command, and only for a path your project's permissions allow 10db to read. Allow the path of your dev database, and put it where ~/code/app/dev.db is.",
  },
  {
    key: 'seed',
    title: 'Start from sample data',
    line: 'The reviewer sees made-up data instead of yours. Best when your dev data holds anything real. This one is for Postgres, and your db:reset must make the database when it is missing.',
    blocks: [
      {
        where: 'Start Command',
        code: 'export DATABASE_URL="postgres://127.0.0.1/review_${TENDB_GUEST_ID}_${TENDB_REVIEW_GENERATION}"\npnpm db:reset --seed && pnpm start',
      },
      {
        where: 'Teardown Command',
        code: 'dropdb -h 127.0.0.1 --if-exists "review_${TENDB_GUEST_ID}_${TENDB_REVIEW_GENERATION}"',
      },
    ],
  },
  {
    key: 'readonly',
    title: 'Let the reviewer look but not change anything',
    line: 'Points the copy at your dev database through a user that can only read.',
    blocks: [
      {
        where: 'Run once in psql, connected to your dev database (psql app_dev)',
        code: 'CREATE ROLE review_ro LOGIN;\nGRANT SELECT ON ALL TABLES IN SCHEMA public TO review_ro;',
      },
      {
        where: 'Start Command',
        code: 'DATABASE_URL="postgres://review_ro@127.0.0.1/app_dev" pnpm start',
      },
    ],
    catch:
      "Many apps write on every visit (sessions, sign-ins, timestamps) and break when they can't. Try it before sending. The role sees the tables that exist when you run the grant, so run it again after a migration, and a Postgres that asks for a password needs one for this role.",
  },
  {
    key: 'user',
    title: 'Sign the reviewer in as a limited user',
    line: 'The Sign-In Command chooses who the reviewer is in your app. Pick an account that can only do what they should.',
    catch:
      'dev-login stands for a script your own app provides: 10db runs the command and reads the last line it prints, a route of your app (or a URL on its own address), as the way in.',
    blocks: [
      {
        where: 'Sign-In Command',
        code: 'pnpm --silent dev-login --email viewer@example.com --print-url',
      },
    ],
  },
];
