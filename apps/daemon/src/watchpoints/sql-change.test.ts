import { WatchpointChange } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { classifySql } from './sql-change';

const added = (body: string) => ({
  status: 'A',
  clipped: false,
  patch: `diff --git a/m.sql b/m.sql\nnew file mode 100644\n--- /dev/null\n+++ b/m.sql\n@@ -0,0 +1,3 @@\n${body
    .split('\n')
    .map((l) => `+${l}`)
    .join('\n')}\n`,
});

const { Risky, Additive, Unknown } = WatchpointChange;

describe('classifySql', () => {
  it.each([
    [
      'a new table and index',
      'CREATE TABLE `notes` (\n\t`id` text PRIMARY KEY NOT NULL\n);\n--> statement-breakpoint\nCREATE INDEX `notes_idx` ON `notes` (`id`);',
      Additive,
    ],
    ['a nullable column', 'ALTER TABLE `tasks` ADD `due` text;', Additive],
    ['a column named like a keyword', 'ALTER TABLE `tasks` ADD `checked_at` text;', Additive],
    [
      'a NOT NULL column with a default',
      "ALTER TABLE `tasks` ADD `kind` text DEFAULT 'task' NOT NULL;",
      Additive,
    ],
    ['a NOT NULL column with no default', 'ALTER TABLE `tasks` ADD `kind` text NOT NULL;', Risky],
    ['a NOT NULL column named default', 'ALTER TABLE `tasks` ADD `default` text NOT NULL;', Risky],
    [
      'a NOT NULL column with DEFAULT NULL',
      'ALTER TABLE `tasks` ADD `kind` text NOT NULL DEFAULT NULL;',
      Risky,
    ],
    ['a rename', 'ALTER TABLE `tasks` RENAME COLUMN `name` TO `title`;', Risky],
    ['a drop', 'DROP TABLE `old_notes`;', Risky],
    ['a type change', 'ALTER TABLE tasks ALTER COLUMN due TYPE integer;', Risky],
    ['a backfill', "UPDATE tasks SET kind = 'task';", Risky],
    ['a delete', 'DELETE FROM tasks WHERE done = 1;', Risky],
    [
      'a rebuild',
      'PRAGMA foreign_keys=OFF;\nCREATE TABLE `__new_tasks` (`id` text);\nINSERT INTO `__new_tasks` SELECT `id` FROM `tasks`;\nPRAGMA foreign_keys=ON;',
      Risky,
    ],
    [
      'a statement no rule knows',
      'CREATE TRIGGER t AFTER INSERT ON a BEGIN SELECT 1; END;',
      Unknown,
    ],
    [
      'a string holding a comment marker before a drop',
      "INSERT INTO t VALUES ('--');\nDROP TABLE x;",
      Risky,
    ],
    [
      'a string holding a semicolon before a drop',
      "INSERT INTO t VALUES (';'); DROP TABLE x;",
      Risky,
    ],
    ['a string that never closes', "CREATE TABLE a (b text DEFAULT 'x);\nDROP TABLE y;", Unknown],
    [
      'a dollar-quoted block holding a drop',
      'CREATE TABLE t (a int);\nDO $x$ BEGIN DROP TABLE y; END $x$;',
      Unknown,
    ],
    [
      'a nested comment hiding a drop',
      'CREATE TABLE t (a int);\n/* /* */ DROP TABLE y; */',
      Unknown,
    ],
    [
      'an executable comment holding a drop',
      'CREATE TABLE t (a int);\n/*! DROP TABLE y */;',
      Unknown,
    ],
    [
      'a MariaDB executable comment holding a drop',
      'CREATE TABLE t (a int);\n/*M! DROP TABLE y */;',
      Unknown,
    ],
    [
      'a double dash with no space, which MySQL reads as code',
      'CREATE TABLE t (a int);\n--x DROP TABLE y;',
      Unknown,
    ],
    [
      'a drizzle migration with its breakpoints',
      "CREATE TABLE `notes` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`kind` text DEFAULT 'note' NOT NULL\n);\n--> statement-breakpoint\nALTER TABLE `tasks` ADD `note_id` text REFERENCES notes(id);\n--> statement-breakpoint\nCREATE UNIQUE INDEX `notes_kind` ON `notes` (`kind`);",
      Additive,
    ],
    ['a statement the allowlist does not name', 'CREATE TABLE a (id text) AS SELECT 1', Unknown],
    ['a table built from a query', 'CREATE TABLE t (a int) AS SELECT 1', Unknown],
    ['a table that inherits', 'CREATE TABLE t (a int) INHERITS (p);', Unknown],
    ['a partitioned table', 'CREATE TABLE t (a int) PARTITION BY RANGE (a);', Unknown],
    ['a STRICT table', 'CREATE TABLE t (a int) STRICT, WITHOUT ROWID;', Additive],
    ['a partial index', 'CREATE INDEX i ON t (a) WHERE b = 1;', Unknown],
    [
      'a breakpoint with a drop on its line',
      'CREATE TABLE t (a int);\n--> statement-breakpoint DROP TABLE y;',
      Unknown,
    ],
    ['a bracketed identifier', 'CREATE TABLE [t] (a int);', Unknown],
    ['an additive and a risky statement', 'CREATE TABLE a (id text);\nDROP TABLE b;', Risky],
  ])('%s is %s', (_name, sql, want) => {
    expect(classifySql(added(sql))).toBe(want);
  });

  it('calls statements appended to an existing migration unknown', () => {
    const appended = {
      status: 'M',
      clipped: false,
      patch:
        'diff --git a/m.sql b/m.sql\n--- a/m.sql\n+++ b/m.sql\n@@ -3 +3,2 @@\n ALTER TABLE a ADD b text;\n+ALTER TABLE a ADD c text;\n',
    };
    expect(classifySql(appended)).toBe(Unknown);
  });

  it('calls an edit that removes lines of a migration risky, and a clipped file unknown', () => {
    const edited = {
      status: 'M',
      clipped: false,
      patch:
        'diff --git a/m.sql b/m.sql\n--- a/m.sql\n+++ b/m.sql\n@@ -1 +1 @@\n-ALTER TABLE a ADD b text;\n+ALTER TABLE a ADD c text;\n',
    };
    expect(classifySql(edited)).toBe(Risky);
    expect(classifySql({ ...edited, clipped: true })).toBe(Unknown);
  });
});
