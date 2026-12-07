/**
 * Reads the lane transcripts Claude Code keeps under `~/.claude/projects`, for the measurement scripts.
 * A lane's worktree lives under `~/.10db/worktrees`, so its project folder's name holds `10db-worktrees`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

const DAY_MS = 24 * 60 * 60 * 1000;

export const TranscriptLine = z.looseObject({
  type: z.string(),
  timestamp: z.string().optional(),
  message: z
    .looseObject({
      id: z.string().optional(),
      model: z.string().optional(),
      usage: z
        .looseObject({
          input_tokens: z.number().optional(),
          cache_creation_input_tokens: z.number().optional(),
          cache_read_input_tokens: z.number().optional(),
          cache_creation: z
            .looseObject({
              ephemeral_5m_input_tokens: z.number().optional(),
              ephemeral_1h_input_tokens: z.number().optional(),
            })
            .optional(),
        })
        .optional(),
      content: z.union([
        z.string(),
        z.array(
          z.looseObject({
            type: z.string(),
            text: z.string().optional(),
            id: z.string().optional(),
            name: z.string().optional(),
            input: z.unknown().optional(),
            tool_use_id: z.string().optional(),
            is_error: z.boolean().optional(),
            content: z.unknown().optional(),
          }),
        ),
      ]),
    })
    .optional(),
});
export type TranscriptLine = z.infer<typeof TranscriptLine>;

/** One lane session's transcript and the lane worktree it ran in. */
export interface LaneTranscript {
  readonly path: string;
  /** The project folder's name: one per lane worktree, which can hold more than one task's sessions. */
  readonly worktree: string;
}

/** The lane transcripts changed in the last `days` days, newest first. */
export function laneTranscripts(days: number): LaneTranscript[] {
  const root = join(homedir(), '.claude', 'projects');
  const since = Date.now() - days * DAY_MS;
  return readdirSync(root)
    .filter((slug) => slug.includes('10db-worktrees'))
    .flatMap((slug) =>
      readdirSync(join(root, slug))
        .filter((f) => f.endsWith('.jsonl'))
        .map((f) => ({ path: join(root, slug, f), worktree: slug })),
    )
    .map((t) => ({ ...t, mtime: statSync(t.path).mtimeMs }))
    .filter((t) => t.mtime >= since)
    .sort((a, b) => b.mtime - a.mtime)
    .map(({ path, worktree }) => ({ path, worktree }));
}

/** A transcript's lines that parse; a line that does not is skipped. */
export function linesOf(path: string): TranscriptLine[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .flatMap((line) => {
      if (line.trim() === '') return [];
      try {
        const parsed = TranscriptLine.safeParse(JSON.parse(line));
        return parsed.success ? [parsed.data] : [];
      } catch {
        return [];
      }
    });
}

/** A message's text blocks joined, or null when it has none. */
export function textOf(line: TranscriptLine): string | null {
  const content = line.message?.content;
  if (content === undefined) return null;
  if (typeof content === 'string') return content;
  const texts = content.flatMap((b) => (b.type === 'text' && b.text ? [b.text] : []));
  return texts.length > 0 ? texts.join('\n') : null;
}
