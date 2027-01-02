import {
  EventType,
  KnowledgeScope,
  PrincipleId,
  ProjectId,
  type KnowledgeReachDto,
} from '@10db/contracts';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { currentPrincipleSql } from './principles';
import type { DbReader } from './store';

const Rows = z.array(
  z.object({
    id: PrincipleId,
    projectId: ProjectId,
    runs: z.number().int().nonnegative(),
    reached: z.number().int().nonnegative(),
  }),
);

/**
 * For each current principle of every project, by project: the runs briefed since it was recorded, and those
 * with a briefing that held it. Counted from the `context.packed` events of the sessions started since `since`.
 * The join's order is fixed (`CROSS JOIN`): from the sessions of the window to each one's events by
 * `events_entity_idx`, where SQLite's own pick reads every session event in the log.
 */
export function principleReach(db: DbReader, since: string): KnowledgeReachDto['principles'] {
  const rows = Rows.parse(
    db.all(sql`
      WITH mine AS (
        SELECT p.id, p.created_at FROM principles p
        WHERE p.scope = ${KnowledgeScope.You} AND ${currentPrincipleSql}
      ),
      briefings AS MATERIALIZED (
        SELECT w.project_id AS projectId, s.workstream_id AS run, e.at AS at, e.data AS data
        FROM sessions s
        CROSS JOIN events e
          ON e.entity_type = 'session' AND e.entity_id = s.id AND e.type = ${EventType.ContextPacked}
        JOIN workstreams w ON w.id = s.workstream_id
        WHERE s.started_at >= ${since}
      ),
      held AS (
        SELECT j.value AS id, b.projectId AS projectId, COUNT(DISTINCT b.run) AS reached
        FROM briefings b, json_each(b.data, '$.principles') j
        WHERE j.value IN (SELECT id FROM mine)
        GROUP BY j.value, b.projectId
      ),
      runs AS (SELECT projectId, run, MAX(at) AS last FROM briefings GROUP BY projectId, run)
      SELECT mine.id AS id, runs.projectId AS projectId, COUNT(*) AS runs,
        COALESCE(held.reached, 0) AS reached
      FROM mine
      JOIN runs ON runs.last >= mine.created_at
      LEFT JOIN held ON held.id = mine.id AND held.projectId = runs.projectId
      GROUP BY mine.id, runs.projectId
      ORDER BY mine.id, runs.projectId`),
  );
  const byPrinciple = Map.groupBy(rows, (row) => row.id);
  return [...byPrinciple].map(([id, of]) => ({
    id,
    projects: of.map(({ projectId, runs, reached }) => ({ projectId, runs, reached })),
  }));
}
