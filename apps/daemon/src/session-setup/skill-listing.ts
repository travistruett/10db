import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { SkillListing, type SkillOverrides } from '../sandbox';

/** The plugin the builder's own skills load under in a 10db session (`sandbox/setup-dir.ts`). */
const YOURS_PLUGIN = 'yours';
/** The namespace Claude Code gives a claude.ai-synced skill whose bare name is taken. */
const SYNCED_NAMESPACE = 'anthropic-skills';

const LISTINGS = Object.values(SkillListing);

/** Only this key of the builder's settings is read; the rest of the file is never loaded. */
const ListingSettings = z.looseObject({
  skillOverrides: z.record(z.string(), z.unknown()).optional(),
});

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * The builder's own `skillOverrides` (`~/.claude/settings.json`), but `on` and values Claude Code doesn't
 * take. A bare name is the builder's skill too, which a 10db session loads under `yours:`.
 */
function builderOverrides(home: string): Record<string, SkillListing> {
  const parsed = ListingSettings.safeParse(readJson(join(home, '.claude', 'settings.json')));
  if (!parsed.success) return {};
  const kept: Record<string, SkillListing> = {};
  for (const [name, value] of Object.entries(parsed.data.skillOverrides ?? {})) {
    const listing = LISTINGS.find((l) => l === value);
    if (listing === undefined || listing === SkillListing.On) continue;
    kept[name] = listing;
    if (!name.includes(':')) kept[`${YOURS_PLUGIN}:${name}`] = listing;
  }
  return kept;
}

/** The skills Claude Code synced from claude.ai (`~/.claude/skills/synced/<name>/SKILL.md`), by name. */
function syncedSkills(home: string): string[] {
  const root = join(home, '.claude', 'skills', 'synced');
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.') && existsSync(join(root, e.name, 'SKILL.md')))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** Whether one of the builder's own skill folders has the name, which Claude Code lists under it bare. */
function builderSkillNamed(home: string, name: string): boolean {
  return [join(home, '.claude', 'skills', name), join(home, '.agents', 'skills', name)].some(
    (dir) => existsSync(join(dir, 'SKILL.md')),
  );
}

/**
 * The listings a session's setup decides before the sandbox adds each kept plugin's skills: every skill
 * synced from claude.ai by name only, under its `anthropic-skills:` name and its bare one unless a skill of
 * the builder's own holds that, and the builder's own overrides over them, so a skill they set off or
 * name-only keeps that.
 */
export function setupSkillOverrides(home: string): SkillOverrides {
  const synced = Object.fromEntries(
    syncedSkills(home).flatMap((name) => [
      ...(builderSkillNamed(home, name) ? [] : [[name, SkillListing.NameOnly] as const]),
      [`${SYNCED_NAMESPACE}:${name}`, SkillListing.NameOnly] as const,
    ]),
  );
  return { ...synced, ...builderOverrides(home) };
}
