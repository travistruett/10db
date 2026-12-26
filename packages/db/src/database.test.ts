import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  DanglingRowsError,
  MigrationIntegrityError,
  migrateDatabase,
  openDatabase,
  schema,
  type TendbDatabase,
} from './index';
import { migrationsBefore, seedOldAccount, seedOldProject } from './migrations-test-support';

let dir: string;
let db: TendbDatabase;

beforeEach(() => {
  // A space in the path mirrors ~/Library/Application Support/10db.
  dir = mkdtempSync(join(tmpdir(), '10db db test '));
  db = openDatabase(join(dir, '10db.sqlite'));
});

afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('openDatabase', () => {
  it('uses WAL and enforces foreign keys', () => {
    expect(db.$client.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('loads the native addon from an explicit path when one is given', () => {
    const missing = join(dir, 'no-such-addon.node');
    expect(() => openDatabase(join(dir, 'other.sqlite'), { nativeBinding: missing })).toThrow(
      /no-such-addon/,
    );
  });
});

describe('migrateDatabase', () => {
  it('creates app_settings and round-trips a JSON value', () => {
    migrateDatabase(db);
    db.insert(schema.appSettings)
      .values({
        key: 'keepAwake',
        value: { mode: 'while-running' },
        updatedAt: '2026-10-13T12:00:00.000Z',
      })
      .run();
    const row = db
      .select()
      .from(schema.appSettings)
      .where(eq(schema.appSettings.key, 'keepAwake'))
      .get();
    expect(row?.value).toEqual({ mode: 'while-running' });
  });

  it('is idempotent', () => {
    migrateDatabase(db);
    expect(() => {
      migrateDatabase(db);
    }).not.toThrow();
  });

  it.each([
    [
      'an applied migration the baseline no longer has',
      "UPDATE __drizzle_migrations SET hash = 'f00d' WHERE rowid = 1",
      'StaleSchemaBaselineError',
    ],
    [
      'more applied migrations than this build has, after a matching prefix',
      "INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('f00d', 1)",
      'NewerSchemaError',
    ],
  ])('refuses a database whose migrations disagree: %s', (_name, tamper, expected) => {
    migrateDatabase(db);
    db.$client.exec(tamper);
    let refusal: unknown;
    try {
      migrateDatabase(db);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(Error);
    expect(refusal).toMatchObject({ name: expected });
    expect(String(refusal)).toContain(join(dir, '10db.sqlite'));
  });
});

describe('a database that already holds a dangling reference', () => {
  it('is refused before any migration runs, naming the rows, and left as it was', () => {
    // The migrations before the conversations, whose copy would move an orphan row and drop its table.
    migrateDatabase(db, migrationsBefore(dir, '0075_conversation_tables'));
    db.$client.pragma('foreign_keys = OFF');
    db.$client
      .prepare(
        `INSERT INTO shape_messages (id, shape_id, author, kind, body, created_at)
         VALUES ('shm_orphan', 'shp_gone', 'builder', 'text', 'hi', '2026-11-13T00:00:00.000Z')`,
      )
      .run();
    db.$client.pragma('foreign_keys = ON');
    const applied = db.$client.prepare('SELECT count(*) FROM __drizzle_migrations').pluck().get();
    let refusal: unknown;
    try {
      migrateDatabase(db);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(DanglingRowsError);
    expect(String(refusal)).toContain('shape_messages');
    expect(db.$client.prepare('SELECT count(*) FROM __drizzle_migrations').pluck().get()).toBe(
      applied,
    );
    expect(
      db.$client.prepare("SELECT name FROM sqlite_master WHERE name = 'conversations'").get(),
    ).toBeUndefined();
  });
});

describe('a migration that leaves a dangling reference', () => {
  it('is refused with a typed error', () => {
    const custom = join(dir, 'dangling');
    mkdirSync(join(custom, 'meta'), { recursive: true });
    writeFileSync(
      join(custom, 'meta/_journal.json'),
      JSON.stringify({
        version: '7',
        dialect: 'sqlite',
        entries: [{ idx: 0, version: '6', when: 1, tag: '0000_dangling', breakpoints: true }],
      }),
    );
    writeFileSync(
      join(custom, '0000_dangling.sql'),
      [
        'CREATE TABLE parent (id integer PRIMARY KEY);',
        'CREATE TABLE child (id integer PRIMARY KEY, parent_id integer REFERENCES parent(id));',
        'INSERT INTO child (id, parent_id) VALUES (1, 99);',
      ].join('\n--> statement-breakpoint\n'),
    );
    expect(() => {
      migrateDatabase(db, custom);
    }).toThrow(MigrationIntegrityError);
    expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1);
  });
});

describe('migrating a v0.1.0 database', () => {
  const AT = '2026-10-21T12:00:00.000Z';
  const projectA = 'prj_a';
  const projectB = 'prj_b';

  beforeEach(() => {
    // v0.1.0 shipped the first two migrations.
    migrateDatabase(db, migrationsBefore(dir, '0002_mcp_approval_hosts'));
    // The rows below stand alone: only the columns under test matter.
    db.$client.pragma('foreign_keys = OFF');
    db.$client
      .prepare(
        `INSERT INTO accounts (id, kind, label, payer, settings, lane_cap, created_at, updated_at)
         VALUES ('acc_x', 'subscription', 'main', 'me', '{}', 2, ?, ?)`,
      )
      .run(AT, AT);
    const project = db.$client.prepare(
      `INSERT INTO projects (id, name, repo_path, gate_command, areas, hazards, max_lanes, provider, account_id,
         model, effort, handoff_pct, nudge_pct, human_wait_minutes, created_at, updated_at)
       VALUES (?, ?, ?, 'true', '[]', '[]', 2, 'claude', 'acc_x', 'sonnet', 'medium', 40, 50, 10, ?, ?)`,
    );
    project.run(projectA, 'a', '/tmp/a', AT, AT);
    project.run(projectB, 'b', '/tmp/b', AT, AT);
    for (const [suffix, projectId] of [
      ['a', projectA],
      ['b', projectB],
    ] as const) {
      db.$client
        .prepare(
          `INSERT INTO tasks (id, project_id, title, description, acceptance_criteria, areas, status,
             board_order, workspace_mode, created_at, updated_at)
           VALUES (?, ?, 't', '', '[]', '[]', 'ready', 1, 'shared', ?, ?)`,
        )
        .run(`tsk_${suffix}`, projectId, AT, AT);
      db.$client
        .prepare(
          `INSERT INTO workstreams (id, task_id, project_id, state, next_action, attempt, recovery_attempts,
             model, effort, fence, created_at, updated_at)
           VALUES (?, ?, ?, 'RUNNING', 'none', 1, 0, 'sonnet', 'medium', 1, ?, ?)`,
        )
        .run(`wst_${suffix}`, `tsk_${suffix}`, projectId, AT, AT);
    }
    const claim = db.$client.prepare(
      `INSERT INTO claims (id, project_id, workstream_id, kind, name, exclusive, lease_expires_at, created_at, updated_at)
       VALUES (?, ?, ?, 'hazard', 'docker', 1, ?, ?, ?)`,
    );
    claim.run('clm_a', projectA, 'wst_a', AT, AT, AT);
    claim.run('clm_b', projectB, 'wst_b', AT, AT, AT);
    db.$client
      .prepare(
        `INSERT INTO batches (id, project_id, title, state, base_branch, created_at, updated_at)
         VALUES ('bat_old', ?, 'old', 'OPEN', 'main', ?, ?)`,
      )
      .run(projectA, AT, AT);
    migrateDatabase(db);
    db.$client.pragma('foreign_keys = ON');
  });

  it("every claim's scope is its project", () => {
    const rows = db.$client.prepare('SELECT project_id, scope FROM claims').all() as {
      project_id: string;
      scope: string;
    }[];
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.scope).toBe(row.project_id);
  });

  it("two projects' active claims on the same hazard both survive", () => {
    const rows = db.$client
      .prepare("SELECT id FROM claims WHERE name = 'docker' AND released_at IS NULL ORDER BY id")
      .all();
    expect(rows).toEqual([{ id: 'clm_a' }, { id: 'clm_b' }]);
    expect(() =>
      db.$client
        .prepare(
          `INSERT INTO claims (id, project_id, workstream_id, kind, name, scope, created_at, updated_at)
           VALUES ('clm_c', ?, 'wst_c', 'hazard', 'docker', ?, ?, ?)`,
        )
        .run(projectA, projectA, AT, AT),
    ).toThrow(/UNIQUE constraint failed/);
  });

  it('projects made before copies were the default keep shared mode, with node_modules seeded', () => {
    const rows = db.$client.prepare('SELECT workspace_mode, worktree_seed FROM projects').all() as {
      workspace_mode: string;
      worktree_seed: string;
    }[];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.workspace_mode).toBe('shared');
      expect(JSON.parse(row.worktree_seed)).toEqual(['node_modules']);
    }
  });

  it('the old unfinished batch reads as shared, with no worktree path', () => {
    const row = db.$client.prepare("SELECT worktree_path FROM batches WHERE id = 'bat_old'").get();
    expect(row).toEqual({ worktree_path: null });
    expect(() =>
      db.$client
        .prepare(
          `INSERT INTO batches (id, project_id, title, state, base_branch, created_at, updated_at)
           VALUES ('bat_new', ?, 'new', 'CUTTING', 'main', ?, ?)`,
        )
        .run(projectA, AT, AT),
    ).toThrow(/UNIQUE constraint failed: batches\.project_id/);
  });
});

describe('migrating a database that holds Review cards', () => {
  const AT = '2026-10-21T12:00:00.000Z';

  beforeEach(() => {
    // The migrations before passing the gate stopped raising a Review card.
    migrateDatabase(db, migrationsBefore(dir, '0014_withdraw_review_cards'));
    seedOldAccount(db, AT);
    seedOldProject(db, AT, 'make gate');
    const card = db.$client.prepare(
      `INSERT INTO inbox_items (id, project_id, kind, state, title, body, options, category, urgency, assignee,
         answer, targets, created_at, updated_at)
       VALUES (?, 'prj_a', ?, ?, ?, '', ?, 'product', 'low', 'me', ?, '[]', ?, ?)`,
    );
    const accept = JSON.stringify([{ label: 'accept', description: 'Looks good' }]);
    card.run('inb_review_open', 'review', 'OPEN', 'Review: t', accept, null, AT, AT);
    card.run(
      'inb_review_answered',
      'review',
      'RESOLVED',
      'Review: u',
      accept,
      JSON.stringify({ choice: 'accept' }),
      AT,
      AT,
    );
    card.run(
      'inb_question_open',
      'question',
      'OPEN',
      'Which?',
      JSON.stringify([{ label: 'a', description: '' }]),
      null,
      AT,
      AT,
    );
    migrateDatabase(db);
  });

  function card(id: string): { state: string; updated_at: string } {
    return db.$client.prepare('SELECT state, updated_at FROM inbox_items WHERE id = ?').get(id) as {
      state: string;
      updated_at: string;
    };
  }

  it('withdraws an open Review card, whose only answer just closed it', () => {
    const row = card('inb_review_open');
    expect(row.state).toBe('CANCELLED');
    expect(row.updated_at > AT).toBe(true);
    expect(row.updated_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });

  it('leaves an answered Review card and every other open card as they were', () => {
    expect(card('inb_review_answered')).toEqual({ state: 'RESOLVED', updated_at: AT });
    expect(card('inb_question_open')).toEqual({ state: 'OPEN', updated_at: AT });
  });
});

describe('migrating a database that has a gate command and evidence', () => {
  const AT = '2026-10-21T12:00:00.000Z';

  /** Every migration before 0169, which still had `projects.provider`, whatever later ones add. */
  function migrationsBeforeCiFixKind(): string {
    return migrationsBefore(dir, '0169_ci_fix_kind');
  }

  it('keeps the rows that point at a project and an evidence row', () => {
    migrateDatabase(db, migrationsBeforeCiFixKind());
    const run = (sql: string, ...args: string[]): void => {
      db.$client.prepare(sql).run(...args);
    };
    seedOldAccount(db, AT);
    seedOldProject(db, AT, 'make gate');
    run(
      `INSERT INTO tasks (id, project_id, title, description, acceptance_criteria, areas, status, board_order,
         workspace_mode, created_at, updated_at)
       VALUES ('tsk_a', 'prj_a', 't', '', '[]', '[]', 'queued', 1, 'shared', ?, ?)`,
      AT,
      AT,
    );
    run(
      `INSERT INTO workstreams (id, task_id, project_id, state, next_action, attempt, recovery_attempts, model,
         effort, fence, created_at, updated_at)
       VALUES ('wst_a', 'tsk_a', 'prj_a', 'QUEUED', '{"kind":"start"}', 0, 0, 'sonnet', 'medium', 0, ?, ?)`,
      AT,
      AT,
    );
    run(
      `INSERT INTO evidence (id, workstream_id, kind, command, exit_code, summary, commit_shas, created_at)
       VALUES ('evd_a', 'wst_a', 'gate', 'make gate', 0, 'ok', '[]', ?)`,
      AT,
    );
    migrateDatabase(db);
    expect(db.$client.prepare('SELECT gate_command FROM projects').all()).toEqual([
      { gate_command: 'make gate' },
    ]);
    expect(db.$client.prepare('SELECT project_id FROM tasks').all()).toEqual([
      { project_id: 'prj_a' },
    ]);
    expect(db.$client.prepare('SELECT command, exit_code FROM evidence').all()).toEqual([
      { command: 'make gate', exit_code: 0 },
    ]);
    db.$client.prepare('UPDATE projects SET gate_command = NULL').run();
    expect(db.$client.pragma('foreign_key_check')).toEqual([]);
  });
});

describe('migrating a task headline into its title', () => {
  it('makes the headline the title where one exists and keeps the title otherwise', () => {
    const AT = '2026-11-02T12:00:00.000Z';
    // The migrations before the headline was merged into the title.
    migrateDatabase(db, migrationsBefore(dir, '0104_task_headline_into_title'));
    const run = (sql: string, ...args: string[]): void => {
      db.$client.prepare(sql).run(...args);
    };
    seedOldAccount(db, AT);
    seedOldProject(db, AT, 'make gate');
    const insertTask = (id: string, title: string, headline: string): void => {
      run(
        `INSERT INTO tasks (id, project_id, title, headline, description, acceptance_criteria, areas, status,
           board_order, workspace_mode, created_at, updated_at)
         VALUES (?, 'prj_a', ?, ?, '', '[]', '[]', 'open', 1, 'shared', ?, ?)`,
        id,
        title,
        headline,
        AT,
        AT,
      );
    };
    insertTask('tsk_a', 'A long precise promise for git', 'Odd files cannot freeze 10db');
    insertTask('tsk_b', 'No headline here', '');
    migrateDatabase(db);
    expect(db.$client.prepare('SELECT id, title FROM tasks ORDER BY id').all()).toEqual([
      { id: 'tsk_a', title: 'Odd files cannot freeze 10db' },
      { id: 'tsk_b', title: 'No headline here' },
    ]);
  });
});

describe('migrating to the 30 / 40 context thresholds', () => {
  it('moves projects on the old 40 / 50 pair and keeps every pair the builder tuned', () => {
    const AT = '2026-11-25T12:00:00.000Z';
    migrateDatabase(db, migrationsBefore(dir, '0118_flimsy_franklin_storm'));
    const run = (sql: string, ...args: (string | number)[]): void => {
      db.$client.prepare(sql).run(...args);
    };
    seedOldAccount(db, AT);
    const insertProject = (id: string, handoff: number, nudge: number): void => {
      run(
        `INSERT INTO projects (id, name, repo_path, gate_command, areas, hazards, max_lanes, provider, account_id,
           handoff_pct, nudge_pct, human_wait_minutes, created_at, updated_at)
         VALUES (?, ?, ?, 'make gate', '[]', '[]', 2, 'claude', 'acc_x', ?, ?, 10, ?, ?)`,
        id,
        id,
        `/tmp/${id}`,
        handoff,
        nudge,
        AT,
        AT,
      );
    };
    insertProject('prj_old', 40, 50);
    insertProject('prj_nudge_tuned', 40, 60);
    insertProject('prj_handoff_tuned', 35, 50);
    migrateDatabase(db);
    expect(
      db.$client.prepare('SELECT id, handoff_pct, nudge_pct FROM projects ORDER BY id').all(),
    ).toEqual([
      { id: 'prj_handoff_tuned', handoff_pct: 35, nudge_pct: 50 },
      { id: 'prj_nudge_tuned', handoff_pct: 40, nudge_pct: 60 },
      { id: 'prj_old', handoff_pct: 30, nudge_pct: 40 },
    ]);
    expect(db.$client.pragma('foreign_key_check')).toEqual([]);
  });
});

describe('migrating to per-task placement', () => {
  const AT = '2026-10-29T12:00:00.000Z';

  beforeEach(() => {
    // The migrations before placement moved onto the task.
    migrateDatabase(db, migrationsBefore(dir, '0015_task_placement_columns'));
    const run = (sql: string, ...args: string[]): void => {
      db.$client.prepare(sql).run(...args);
    };
    seedOldAccount(db, AT);
    for (const [id, mode, delivery] of [
      ['prj_copies', 'worktree', 'pull_request'],
      ['prj_folder', 'shared', 'pull_request'],
      ['prj_local', 'shared', 'local'],
    ] as const) {
      run(
        `INSERT INTO projects (id, name, repo_path, gate_command, areas, hazards, max_lanes, provider, account_id,
           handoff_pct, nudge_pct, human_wait_minutes, delivery, workspace_mode, created_at, updated_at)
         VALUES (?, ?, ?, 'true', '[]', '[]', 2, 'claude', 'acc_x', 40, 50, 10, ?, ?, ?, ?)`,
        id,
        id,
        `/tmp/${id}`,
        delivery,
        mode,
        AT,
        AT,
      );
      for (const [suffix, status] of [
        ['open', 'open'],
        ['done', 'done'],
      ] as const)
        run(
          `INSERT INTO tasks (id, project_id, title, description, acceptance_criteria, areas, status, board_order,
             workspace_mode, created_at, updated_at)
           VALUES (?, ?, 't', '', '[]', '[]', ?, 1, 'shared', ?, ?)`,
          `tsk_${id}_${suffix}`,
          id,
          status,
          AT,
          AT,
        );
    }
    run(
      `INSERT INTO workstreams (id, task_id, project_id, state, next_action, attempt, recovery_attempts, model,
         effort, fence, created_at, updated_at)
       VALUES ('wst_a', 'tsk_prj_copies_done', 'prj_copies', 'DONE', '{"kind":"start"}', 0, 0, 'sonnet', 'medium', 0, ?, ?)`,
      AT,
      AT,
    );
    migrateDatabase(db);
  });

  it('sets worktree on every task of a worktree-mode project, started or not, and shared on the rest', () => {
    const rows = db.$client
      .prepare('SELECT id, workspace_mode, placement_reason FROM tasks ORDER BY id')
      .all();
    expect(rows).toEqual([
      { id: 'tsk_prj_copies_done', workspace_mode: 'worktree', placement_reason: null },
      { id: 'tsk_prj_copies_open', workspace_mode: 'worktree', placement_reason: null },
      { id: 'tsk_prj_folder_done', workspace_mode: 'shared', placement_reason: null },
      { id: 'tsk_prj_folder_open', workspace_mode: 'shared', placement_reason: null },
      { id: 'tsk_prj_local_done', workspace_mode: 'shared', placement_reason: null },
      { id: 'tsk_prj_local_open', workspace_mode: 'shared', placement_reason: null },
    ]);
  });

  it('backfills every project to isolate migrations and deps, and keeps its default mode', () => {
    const rows = db.$client
      .prepare('SELECT id, workspace_mode, isolate FROM projects ORDER BY id')
      .all() as { id: string; workspace_mode: string; isolate: string }[];
    expect(rows.map((r): unknown[] => [r.id, r.workspace_mode, JSON.parse(r.isolate)])).toEqual([
      ['prj_copies', 'worktree', ['migrations', 'deps']],
      ['prj_folder', 'shared', ['migrations', 'deps']],
      ['prj_local', 'shared', ['migrations', 'deps']],
    ]);
    expect(db.$client.pragma('foreign_key_check')).toEqual([]);
  });
});

describe('migrating to Shape sessions (Shape spec §5.1, §13)', () => {
  const AT = '2026-11-02T12:00:00.000Z';

  beforeEach(() => {
    // The migrations before a session could belong to a Shape conversation.
    migrateDatabase(db, migrationsBefore(dir, '0027_shape_tables'));
    const run = (sql: string, ...args: string[]): void => {
      db.$client.prepare(sql).run(...args);
    };
    seedOldAccount(db, AT);
    seedOldProject(db, AT, 'make gate');
    run(
      `INSERT INTO tasks (id, project_id, title, description, acceptance_criteria, areas, status, board_order,
         workspace_mode, created_at, updated_at)
       VALUES ('tsk_a', 'prj_a', 't', '', '[]', '[]', 'open', 1, 'shared', ?, ?)`,
      AT,
      AT,
    );
    run(
      `INSERT INTO workstreams (id, task_id, project_id, state, next_action, attempt, recovery_attempts,
         model, effort, fence, created_at, updated_at)
       VALUES ('wst_a', 'tsk_a', 'prj_a', 'RUNNING', '"none"', 1, 0, 'sonnet', 'medium', 1, ?, ?)`,
      AT,
      AT,
    );
    run(
      `INSERT INTO sessions (id, workstream_id, account_id, sequence, provider, model, effort, mode,
         mcp_token_hash, started_at, input_tokens, output_tokens, cached_tokens, created_at, updated_at)
       VALUES ('ses_a', 'wst_a', 'acc_x', 1, 'claude', 'sonnet', 'medium', 'managed', 'hash-a', ?, 120, 12, 3, ?, ?)`,
      AT,
      AT,
      AT,
    );
    run(
      `INSERT INTO handoffs (id, workstream_id, session_id, content, git_head, git_changed_files, git_commits, created_at)
       VALUES ('hof_a', 'wst_a', 'ses_a', '{}', 'abc', '[]', '[]', ?)`,
      AT,
    );
    run(`INSERT INTO sources (id, kind, ref, created_at) VALUES ('src_a', 'builder', '{}', ?)`, AT);
    run(
      `INSERT INTO decisions (id, project_id, question, choice, rationale, decided_by, scope, source_id,
         created_at, updated_at)
       VALUES ('dec_a', 'prj_a', 'Which queue library?', 'BullMQ', 'Redis', 'me', 'project', 'src_a', ?, ?)`,
      AT,
      AT,
    );
    // Through the migration under test: a later one replaces `shape_id` and this CHECK.
    migrateDatabase(db, migrationsBefore(dir, '0029_tiny_phantom_reporter'));
  });

  it('keeps a lane session and its handoff, with no shape', () => {
    expect(
      db.$client.prepare('SELECT id, workstream_id, shape_id, input_tokens FROM sessions').all(),
    ).toEqual([{ id: 'ses_a', workstream_id: 'wst_a', shape_id: null, input_tokens: 120 }]);
    expect(db.$client.prepare('SELECT id, session_id FROM handoffs').all()).toEqual([
      { id: 'hof_a', session_id: 'ses_a' },
    ]);
    expect(db.$client.pragma('foreign_key_check')).toEqual([]);
  });

  it('still enforces that a session has exactly one of a workstream and a shape', () => {
    expect(() =>
      db.$client.prepare("UPDATE sessions SET workstream_id = NULL WHERE id = 'ses_a'").run(),
    ).toThrow(/CHECK constraint failed/);
  });

  it('keeps decisions searchable and not withdrawn', () => {
    expect(
      db.$client
        .prepare(
          `SELECT d.id, d.withdrawn_at FROM decisions_fts f JOIN decisions d ON d.rowid = f.rowid
           WHERE decisions_fts MATCH 'queue'`,
        )
        .all(),
    ).toEqual([{ id: 'dec_a', withdrawn_at: null }]);
  });
});

describe('migrating to lane time (Shape spec §8)', () => {
  const AT = '2026-11-02T12:00:00.000Z';

  beforeEach(() => {
    // The migrations before task_lane_times.
    migrateDatabase(db, migrationsBefore(dir, '0031_brown_banshee'));
    const run = (sql: string, ...args: (string | number | null)[]): void => {
      db.$client.prepare(sql).run(...args);
    };
    seedOldAccount(db, AT);
    seedOldProject(db, AT, 'make gate');
    // Finished with two ended sessions, finished with one never ended, and still running.
    const cases: readonly [string, string, readonly (readonly [string, string | null])[]][] = [
      [
        'wst_done',
        'DONE',
        [
          ['09:00', '09:30'],
          ['10:00', '10:45'],
        ],
      ],
      ['wst_open', 'DONE', [['09:00', null]]],
      ['wst_run', 'RUNNING', [['09:00', '09:10']]],
    ];
    const at = (hm: string): string => `2026-11-01T${hm}:00.000Z`;
    for (const [ws, state, spans] of cases) {
      const task = ws.replace('wst', 'tsk');
      run(
        `INSERT INTO tasks (id, project_id, title, description, acceptance_criteria, areas, status, board_order,
           workspace_mode, created_at, updated_at)
         VALUES (?, 'prj_a', 't', '', '[]', '[]', 'done', 1, 'shared', ?, ?)`,
        task,
        AT,
        AT,
      );
      run(
        `INSERT INTO workstreams (id, task_id, project_id, state, next_action, attempt, recovery_attempts,
           model, effort, fence, created_at, updated_at)
         VALUES (?, ?, 'prj_a', ?, '"none"', 1, 0, 'sonnet', 'medium', 1, ?, ?)`,
        ws,
        task,
        state,
        AT,
        AT,
      );
      spans.forEach(([start, end], i) => {
        run(
          `INSERT INTO sessions (id, workstream_id, account_id, sequence, provider, model, effort, mode,
             mcp_token_hash, started_at, ended_at, input_tokens, output_tokens, cached_tokens, created_at, updated_at)
           VALUES (?, ?, 'acc_x', ?, 'claude', 'sonnet', 'medium', 'managed', ?, ?, ?, 1, 1, 0, ?, ?)`,
          `ses_${ws}_${String(i)}`,
          ws,
          i + 1,
          `hash-${ws}-${String(i)}`,
          at(start),
          end === null ? null : at(end),
          AT,
          AT,
        );
      });
    }
    migrateDatabase(db);
  });

  it('backfills a finished workstream from its sessions alone, marked sessions-only', () => {
    const rows = db.$client
      .prepare('SELECT workstream_id, task_id, lane_minutes, sessions_only FROM task_lane_times')
      .all() as { lane_minutes: number }[];
    expect(rows.map((r) => ({ ...r, lane_minutes: Math.round(r.lane_minutes) }))).toEqual([
      { workstream_id: 'wst_done', task_id: 'tsk_done', lane_minutes: 75, sessions_only: 1 },
    ]);
    expect(db.$client.pragma('foreign_key_check')).toEqual([]);
  });
});

describe('migrating to principles (M3 knowledge)', () => {
  const AT = '2026-11-03T12:00:00.000Z';

  beforeEach(() => {
    // The migrations before the principles table.
    migrateDatabase(db, migrationsBefore(dir, '0035_strong_klaw'));
    const run = (sql: string, ...args: (string | number | null)[]): void => {
      db.$client.prepare(sql).run(...args);
    };
    seedOldAccount(db, AT);
    seedOldProject(db, AT, 'make gate');
    run(`INSERT INTO sources (id, kind, ref, created_at) VALUES ('src_a', 'builder', '{}', ?)`, AT);
    run(
      `INSERT INTO decisions (id, project_id, question, choice, rationale, decided_by, scope, source_id,
         created_at, updated_at)
       VALUES ('dec_a', 'prj_a', 'Which queue library?', 'BullMQ', 'Redis', 'me', 'project', 'src_a', ?, ?)`,
      AT,
      AT,
    );
    run(
      `INSERT INTO decisions (id, project_id, question, choice, rationale, decided_by, scope, source_id,
         withdrawn_at, withdrawn_by, withdrawn_reason, created_at, updated_at)
       VALUES ('dec_w', 'prj_a', 'Which cache?', 'Memcached', 'Old', 'me', 'project', 'src_a',
         ?, 'me', 'wrong', ?, ?)`,
      AT,
      AT,
      AT,
    );
    run(
      `INSERT INTO proposals (id, project_id, kind, title, body, status, source_id, created_at, updated_at)
       VALUES ('prp_a', 'prj_a', 'note', 'A title', 'A body', 'pending', 'src_a', ?, ?)`,
      AT,
      AT,
    );
    migrateDatabase(db);
  });

  const principleHits = (term: string): unknown[] =>
    db.$client
      .prepare(
        `SELECT p.id FROM principles_fts f JOIN principles p ON p.rowid = f.rowid
         WHERE principles_fts MATCH ?`,
      )
      .pluck()
      .all(term);

  it('keeps every decision and its search results', () => {
    expect(db.$client.prepare('SELECT id, choice FROM decisions ORDER BY id').all()).toEqual([
      { id: 'dec_a', choice: 'BullMQ' },
      { id: 'dec_w', choice: 'Memcached' },
    ]);
    expect(
      db.$client
        .prepare(
          `SELECT d.id FROM decisions_fts f JOIN decisions d ON d.rowid = f.rowid
           WHERE decisions_fts MATCH 'queue'`,
        )
        .pluck()
        .all(),
    ).toEqual(['dec_a']);
    expect(db.$client.pragma('foreign_key_check')).toEqual([]);
  });

  it('gains an empty principles table with a working full-text index', () => {
    expect(db.$client.prepare('SELECT count(*) FROM principles').pluck().get()).toBe(0);
    db.$client
      .prepare(
        `INSERT INTO principles (id, project_id, scope, statement, kind, topic_key, status, source_id,
           source_quote, created_at, updated_at)
         VALUES ('pri_a', 'prj_a', 'project', 'Never sleep in tests', 'policy', 'testing.no-sleeps',
           'confirmed', 'src_a', 'wait on a condition', ?, ?)`,
      )
      .run(AT, AT);
    expect(principleHits('sleep')).toEqual(['pri_a']);
    expect(principleHits('testing')).toEqual(['pri_a']);
    expect(principleHits('condition')).toEqual(['pri_a']);

    db.$client
      .prepare("UPDATE principles SET statement = 'Never poll in tests' WHERE id = 'pri_a'")
      .run();
    expect(principleHits('sleep')).toEqual([]);
    expect(principleHits('poll')).toEqual(['pri_a']);
  });

  it('keeps an existing proposal, linked to no principle', () => {
    expect(db.$client.prepare('SELECT id, title, principle_id FROM proposals').all()).toEqual([
      { id: 'prp_a', title: 'A title', principle_id: null },
    ]);
    expect(db.$client.pragma('foreign_key_check')).toEqual([]);
  });
});

describe('migrating to principle and question links (Shape spec §13)', () => {
  const AT = '2026-11-03T12:00:00.000Z';
  const run = (sql: string, ...args: (string | number | null)[]): void => {
    db.$client.prepare(sql).run(...args);
  };
  const link = (id: string, target: Record<string, string>): void => {
    const columns = Object.keys(target);
    run(
      `INSERT INTO shape_links (id, shape_id, proposal_id, key, ${columns.map((c) => `${c}, `).join('')}created_at)
       VALUES (?, 'shp_a', 'shq_a', 'k', ${columns.map(() => '?, ').join('')}?)`,
      id,
      ...Object.values(target),
      AT,
    );
  };

  beforeEach(() => {
    // The migrations before shape_links could name a principle or a question.
    migrateDatabase(db, migrationsBefore(dir, '0039_shape_questions'));
    seedOldAccount(db, AT);
    seedOldProject(db, AT, 'make gate');
    run(
      `INSERT INTO tasks (id, project_id, title, description, acceptance_criteria, areas, status, board_order,
         workspace_mode, created_at, updated_at)
       VALUES ('tsk_a', 'prj_a', 't', '', '[]', '[]', 'open', 1, 'shared', ?, ?)`,
      AT,
      AT,
    );
    run(`INSERT INTO sources (id, kind, ref, created_at) VALUES ('src_a', 'builder', '{}', ?)`, AT);
    run(
      `INSERT INTO decisions (id, project_id, question, choice, rationale, decided_by, scope, source_id,
         created_at, updated_at)
       VALUES ('dec_a', 'prj_a', 'Which queue library?', 'BullMQ', 'Redis', 'me', 'project', 'src_a', ?, ?)`,
      AT,
      AT,
    );
    run(
      `INSERT INTO shapes (id, project_id, title, state, origin, propose_unlocked, round, created_at, updated_at)
       VALUES ('shp_a', 'prj_a', 'Density', 'proposed', 'app', 1, 1, ?, ?)`,
      AT,
      AT,
    );
    run(
      `INSERT INTO shape_proposals (id, shape_id, key, kind, state, round, body, created_at, updated_at)
       VALUES ('shq_a', 'shp_a', 'k', 'task', 'accepted', 1, '{}', ?, ?)`,
      AT,
      AT,
    );
    link('slk_task', { task_id: 'tsk_a' });
    link('slk_decision', { decision_id: 'dec_a' });
    migrateDatabase(db);
  });

  it('keeps every existing link and leaves no dangling reference', () => {
    expect(
      db.$client.prepare('SELECT id, task_id, decision_id FROM shape_links ORDER BY id').all(),
    ).toEqual([
      { id: 'slk_decision', task_id: null, decision_id: 'dec_a' },
      { id: 'slk_task', task_id: 'tsk_a', decision_id: null },
    ]);
    expect(db.$client.pragma('foreign_key_check')).toEqual([]);
  });

  it('links a principle or a question, and still demands exactly one target', () => {
    run(
      `INSERT INTO principles (id, project_id, scope, statement, kind, topic_key, status, source_id,
         created_at, updated_at)
       VALUES ('pri_a', 'prj_a', 'project', 'Never sleep in tests', 'policy', 'testing.no-sleeps',
         'confirmed', 'src_a', ?, ?)`,
      AT,
      AT,
    );
    run(
      `INSERT INTO shape_questions (id, shape_id, proposal_id, key, text, for_who, task_id, created_at)
       VALUES ('squ_a', 'shp_a', 'shq_a', 'q', 'Who pays?', 'finance', 'tsk_a', ?)`,
      AT,
    );
    expect(() => {
      link('slk_principle', { principle_id: 'pri_a' });
    }).not.toThrow();
    expect(() => {
      link('slk_question', { question_id: 'squ_a' });
    }).not.toThrow();
    expect(() => {
      link('slk_none', {});
    }).toThrow(/CHECK constraint failed/);
    expect(() => {
      link('slk_two', { principle_id: 'pri_a', task_id: 'tsk_a' });
    }).toThrow(/CHECK constraint failed/);
  });
});

describe('migrating to the inline image count (Shape spec §5.4)', () => {
  const AT = '2026-11-03T12:00:00.000Z';

  beforeEach(() => {
    // The migrations before shape_files recorded which files went inline.
    migrateDatabase(db, migrationsBefore(dir, '0043_demonic_stardust'));
    const run = (sql: string, ...args: (string | number | null)[]): void => {
      db.$client.prepare(sql).run(...args);
    };
    seedOldAccount(db, AT);
    seedOldProject(db, AT, 'make gate');
    run(
      `INSERT INTO shapes (id, project_id, title, state, origin, propose_unlocked, round, created_at, updated_at)
       VALUES ('shp_a', 'prj_a', 'Density', 'proposed', 'app', 1, 1, ?, ?)`,
      AT,
      AT,
    );
    for (const [id, toldAt] of [
      ['sfl_told', AT],
      ['sfl_untold', null],
    ] as const) {
      run(
        `INSERT INTO shape_files (id, shape_id, name, media_type, size, stored_path, told_at, created_at)
         VALUES (?, 'shp_a', 'a.png', 'image/png', 1024, '/tmp/a.png', ?, ?)`,
        id,
        toldAt,
        AT,
      );
    }
    // Through the migration under test: shape_files is gone at the head.
    migrateDatabase(db, migrationsBefore(dir, '0045_handy_lady_ursula'));
  });

  it('marks every told file as inline, so a resumed session keeps the old safe count', () => {
    expect(db.$client.prepare('SELECT id, inline_sent FROM shape_files ORDER BY id').all()).toEqual(
      [
        { id: 'sfl_told', inline_sent: 1 },
        { id: 'sfl_untold', inline_sent: 0 },
      ],
    );
  });
});

describe('migrating away the columns nothing reads', () => {
  const AT = '2026-12-25T12:00:00.000Z';
  const DROPPED: Readonly<Record<string, readonly string[]>> = {
    claims: ['exclusive', 'lease_expires_at'],
    conversation_items: ['handed_back_at'],
    kinds: ['fails_at_limit'],
    person_contacts: ['dm_cursor'],
    review_generations: ['kept_sha', 'live_at', 'ended_at'],
    review_links: ['owner_account_id', 'mode', 'guest_decides', 'following', 'triage_acting'],
    review_notes: [
      'state',
      'routed_to',
      'owns',
      'triage_step',
      'message_id',
      'turn_id',
      'status_sent_at',
    ],
    stakeholder_sends: ['closed_reason'],
    workstreams: ['auto_rerun'],
  };

  it('keeps every row, every other value, the indexes and the foreign keys', () => {
    migrateDatabase(db, migrationsBefore(dir, '0193_chemical_runaways'));
    const insert = (table: string, row: Record<string, string | number>): void => {
      const all = { ...row, created_at: AT, updated_at: AT };
      const names = Object.keys(all);
      db.$client
        .prepare(
          `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
        )
        .run(...Object.values(all));
    };
    insert('accounts', {
      id: 'acc_a',
      kind: 'subscription',
      label: 'main',
      payer: 'me',
      settings: '{}',
      lane_cap: 2,
    });
    insert('projects', {
      id: 'prj_a',
      name: 'a',
      repo_path: '/tmp/a',
      areas: '[]',
      hazards: '[]',
      max_lanes: 2,
      account_id: 'acc_a',
      handoff_pct: 40,
      nudge_pct: 30,
      human_wait_minutes: 10,
    });
    insert('tasks', {
      id: 'tsk_a',
      project_id: 'prj_a',
      title: 't',
      description: '',
      acceptance_criteria: '[]',
      areas: '[]',
      status: 'queued',
      board_order: 1,
      workspace_mode: 'shared',
    });
    insert('workstreams', {
      id: 'wst_a',
      task_id: 'tsk_a',
      project_id: 'prj_a',
      state: 'RUNNING',
      next_action: '{"kind":"start"}',
      attempt: 1,
      recovery_attempts: 0,
      model: 'm',
      effort: 'medium',
      fence: 3,
      lease_owner: 'daemon',
      lease_expires_at: AT,
      auto_rerun: 1,
    });
    insert('claims', {
      id: 'clm_a',
      project_id: 'prj_a',
      workstream_id: 'wst_a',
      scope: 'prj_a',
      kind: 'area',
      name: 'api',
      exclusive: 1,
      lease_expires_at: AT,
    });
    insert('conversations', {
      id: 'cnv_a',
      project_id: 'prj_a',
      owner_kind: 'task',
      owner_id: 'tsk_a',
      profile: 'task',
      account_id: 'acc_a',
    });
    insert('conversation_items', {
      id: 'itm_a',
      conversation_id: 'cnv_a',
      seq: 1,
      author: 'builder',
      kind: 'message',
      body: '{}',
      handed_back_at: AT,
    });
    insert('kinds', { id: 'knd_a', key: 'k', label: 'K', position: 99, fails_at_limit: 1 });
    insert('people', { id: 'per_a', handle: 'h', name: 'n' });
    insert('person_contacts', {
      id: 'pct_a',
      person_id: 'per_a',
      team_id: 'T1',
      user_id: 'U1',
      send_mode: 'review',
      dm_channel_id: 'D1',
      dm_cursor: '1.0',
    });
    insert('inbox_items', {
      id: 'inb_a',
      project_id: 'prj_a',
      kind: 'question',
      state: 'open',
      title: 't',
      body: 'b',
      options: '[]',
      category: 'other',
      urgency: 'normal',
      assignee: 'h',
      targets: '[]',
    });
    insert('stakeholder_sends', {
      id: 'snd_a',
      inbox_item_id: 'inb_a',
      state: 'closed',
      text: 'q',
      hits: '[]',
      auto_answers: 2,
      closed_reason: 'builder',
    });
    insert('review_links', {
      id: 'rvl_a',
      project_id: 'prj_a',
      pass_id: 'pas_a',
      task_id: 'tsk_a',
      route: '/',
      name: 'Mark',
      stakeholder_id: 'per_a',
      label: 'l',
      hostname: 'h.test',
      secret_hash: 'x',
      state: 'ready',
      commands: '{}',
      adapter: '{}',
      quota_from: AT,
      expires_at: AT,
      following: 0,
    });
    insert('review_generations', {
      id: 'rvg_a',
      link_id: 'rvl_a',
      number: 1,
      state: 'live',
      built_at: AT,
      live_at: AT,
      kept_sha: 'abc',
    });
    insert('review_notes', {
      id: 'rvn_a',
      link_id: 'rvl_a',
      send_id: 's',
      generation: 1,
      route: '/',
      text: 'fix',
      state: 'received',
      received_at: AT,
    });

    const tables = Object.keys(DROPPED);
    const Row = z.record(z.string(), z.unknown());
    const rows = (table: string) =>
      z.array(Row).parse(db.$client.prepare(`SELECT * FROM ${table} ORDER BY id`).all());
    const shape = () =>
      tables.map((table) => ({
        table,
        indexes: db.$client
          .prepare(
            "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? ORDER BY name",
          )
          .all(table),
        foreignKeys: db.$client.pragma(`foreign_key_list(${table})`),
      }));
    const shapeBefore = shape();
    const expected = tables.map((table) =>
      rows(table).map((row) =>
        Object.fromEntries(Object.entries(row).filter(([c]) => !DROPPED[table]?.includes(c))),
      ),
    );
    expect(expected.every((kept) => kept.length > 0)).toBe(true);

    migrateDatabase(db);

    // Later migrations may add columns, so a row is compared on what it had.
    expect(tables.map((table) => rows(table))).toMatchObject(expected);
    for (const table of tables)
      for (const column of DROPPED[table] ?? []) expect(rows(table)[0]).not.toHaveProperty(column);
    expect(shape()).toEqual(shapeBefore);
    expect(db.$client.pragma('foreign_key_check')).toEqual([]);
  });
});
