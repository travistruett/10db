import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SKILL_NAMES } from '@10db/contracts';
import { z } from 'zod';

/** The plugin directory injected into managed sessions. */
export const HARNESS_PLUGIN_DIR = resolve(import.meta.dirname, '../plugin');

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;

/** Plain single-line scalars only: a quote or block indicator would be kept literally. */
const PlainValue = z
  .string()
  .min(1)
  .refine((value) => !/^[>|"']/.test(value), 'must be a plain single-line value');

function frontmatterFields(block: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const line of block.split('\n')) {
    const match = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) fields[match[1]] = match[2].trim();
  }
  return fields;
}

/**
 * A craft skill's text for a session that has no plugin to load it from: its body, with the frontmatter's
 * description (when to use it) under the body's heading, since Claude Code reads that line before it loads a
 * skill and a session handed the body alone would follow every skill at once; null for a name that is not a
 * craft skill or a file that cannot be read.
 */
export function readSkillBody(name: string, dir: string = HARNESS_PLUGIN_DIR): string | null {
  if (!SKILL_NAMES.some((known) => known === name)) return null;
  let text: string;
  try {
    text = readFileSync(join(dir, 'skills', name, 'SKILL.md'), 'utf8');
  } catch {
    return null;
  }
  const match = FRONTMATTER.exec(text);
  const body = (match ? text.slice(match[0].length) : text).trim();
  const when = match?.[1] === undefined ? undefined : frontmatterFields(match[1])['description'];
  if (when === undefined || when === '') return body;
  const heading = /^# [^\n]*\n/.exec(body)?.[0];
  return heading === undefined
    ? `${when}\n\n${body}`
    : `${heading}\n${when}\n\n${body.slice(heading.length).trim()}`;
}

/** The default personas 10db seeds when it starts (spec §11.3), one per flow role. */
export const PERSONA_KEYS = ['implementer', 'plan-reviewer', 'planner', 'qa', 'reviewer'] as const;

/** A persona's instructions ride in every session prompt for its step, so they stay short. */
export const MAX_PERSONA_BYTES = 4096;

const PERSONA_KEY = /^[a-z][a-z0-9-]{0,39}$/;

const PersonaFrontmatter = z
  .object({
    name: PlainValue,
    role: z.enum(['plan', 'plan_review', 'implement', 'review', 'qa']),
    tools: z.enum(['read_only', 'edit']),
    skills: z
      .string()
      .optional()
      .transform((list) =>
        list
          ? list
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
      )
      .pipe(z.array(z.enum(SKILL_NAMES))),
  })
  .refine((p) => (p.role === 'implement') === (p.tools === 'edit'), {
    error: 'only the implement role edits',
  });

export interface HarnessPersona {
  readonly key: string;
  readonly name: string;
  readonly role: z.infer<typeof PersonaFrontmatter>['role'];
  readonly tools: z.infer<typeof PersonaFrontmatter>['tools'];
  readonly skills: readonly string[];
  readonly instructions: string;
}

/** A persona file is unreadable, misnamed or has invalid frontmatter or instructions. */
export class PersonaManifestError extends Error {
  override name = 'PersonaManifestError';

  constructor(path: string, reason: string, options?: ErrorOptions) {
    super(`${path}: ${reason}`, options);
  }
}

function readPersona(root: string, file: string): HarnessPersona {
  const path = join(root, file);
  const key = file.slice(0, -'.md'.length);
  if (!PERSONA_KEY.test(key))
    throw new PersonaManifestError(path, 'the file name must be a lowercase key');
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new PersonaManifestError(path, 'cannot be read', { cause: error });
  }
  const match = FRONTMATTER.exec(text);
  if (!match?.[1]) throw new PersonaManifestError(path, 'frontmatter is missing');
  const parsed = PersonaFrontmatter.safeParse(frontmatterFields(match[1]));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => i.message).join(', ');
    throw new PersonaManifestError(
      path,
      `frontmatter needs a name, a role, tools and known skills (${issues})`,
    );
  }
  const instructions = text.slice(match[0].length).trim();
  if (instructions.length === 0) throw new PersonaManifestError(path, 'the instructions are empty');
  if (Buffer.byteLength(instructions, 'utf8') >= MAX_PERSONA_BYTES)
    throw new PersonaManifestError(
      path,
      `the instructions must be under ${String(MAX_PERSONA_BYTES)} bytes`,
    );
  return { key, ...parsed.data, instructions };
}

export function readDefaultPersonas(dir: string = HARNESS_PLUGIN_DIR): HarnessPersona[] {
  const root = join(dir, 'personas');
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => readPersona(root, entry.name))
    .sort((a, b) => a.key.localeCompare(b.key));
}
