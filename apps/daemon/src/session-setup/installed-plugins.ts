import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/** A plugin of the builder's: one Claude Code installed, or one it synced from claude.ai. */
export interface InstalledPlugin {
  /** `name@marketplace`; a synced plugin's marketplace is `SYNCED_MARKETPLACE`. */
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly installPath: string;
  /**
   * Its state in Claude Code's own `enabledPlugins`, a plugin that file doesn't name being on; a synced
   * plugin is on unless the builder's `syncClaudeAiPlugins` is false.
   */
  readonly enabledInClaude: boolean;
}

/** Claude Code's plugin list exists but is not the shape 10db reads. */
export class InstalledPluginsError extends Error {
  override readonly name = 'InstalledPluginsError';
}

/** The marketplace part of a synced plugin's id: claude.ai syncs it, no marketplace installs it. */
export const SYNCED_MARKETPLACE = 'claude.ai';
/** The version shown for a synced plugin whose manifest names none. */
const SYNCED_VERSION = 'synced from claude.ai';

const InstalledPluginsFile = z.looseObject({
  version: z.literal(2),
  plugins: z.record(
    z.string(),
    z.array(z.looseObject({ scope: z.string(), installPath: z.string(), version: z.string() })),
  ),
});

/** Only these keys of the builder's settings are read; the rest of the file is never loaded. */
const PluginSettings = z.looseObject({
  // Claude Code takes a version list or an object here too; one such entry must not hide the others.
  enabledPlugins: z.record(z.string(), z.unknown()).optional().catch(undefined),
  syncClaudeAiPlugins: z.boolean().optional().catch(undefined),
});
type PluginSettings = z.infer<typeof PluginSettings>;

const PluginManifest = z.looseObject({
  name: z.string().regex(/^[\w.-]+$/),
  version: z.string().optional(),
});

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function pluginSettings(home: string): PluginSettings {
  const text = readText(join(home, '.claude', 'settings.json'));
  if (text === null) return {};
  const parsed = PluginSettings.safeParse(parseJson(text));
  return parsed.success ? parsed.data : {};
}

function pluginName(id: string): string {
  const at = id.lastIndexOf('@');
  return at > 0 ? id.slice(0, at) : id;
}

function folders(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * The plugins Claude Code synced from claude.ai (`~/.claude/plugins/synced/<plugin>`), each named by its
 * manifest. A folder without a manifest 10db reads, or named as an installed plugin is, is not listed.
 */
function syncedPlugins(home: string, on: boolean, taken: ReadonlySet<string>): InstalledPlugin[] {
  const root = join(home, '.claude', 'plugins', 'synced');
  const plugins: InstalledPlugin[] = [];
  for (const folder of folders(root)) {
    const installPath = join(root, folder);
    const text = readText(join(installPath, '.claude-plugin', 'plugin.json'));
    const manifest = text === null ? null : PluginManifest.safeParse(parseJson(text));
    if (manifest?.success !== true || taken.has(manifest.data.name)) continue;
    plugins.push({
      id: `${manifest.data.name}@${SYNCED_MARKETPLACE}`,
      name: manifest.data.name,
      version: manifest.data.version ?? SYNCED_VERSION,
      installPath,
      enabledInClaude: on,
    });
  }
  return plugins;
}

/**
 * The plugins Claude Code installed at user scope (`~/.claude/plugins/installed_plugins.json`), then those it
 * synced from claude.ai, with whether Claude Code has each on. No list gives only the synced ones; a list that
 * doesn't parse throws `InstalledPluginsError`.
 */
export function readInstalledPlugins(home: string): InstalledPlugin[] {
  const settings = pluginSettings(home);
  const plugins: InstalledPlugin[] = [];
  const text = readText(join(home, '.claude', 'plugins', 'installed_plugins.json'));
  if (text !== null) {
    const parsed = InstalledPluginsFile.safeParse(parseJson(text));
    if (!parsed.success)
      throw new InstalledPluginsError("Claude Code's plugin list is not a shape 10db reads");
    const enabled = settings.enabledPlugins ?? {};
    for (const [id, installs] of Object.entries(parsed.data.plugins)) {
      const install = installs.find((i) => i.scope === 'user');
      if (!install) continue;
      plugins.push({
        id,
        name: pluginName(id),
        version: install.version,
        installPath: install.installPath,
        enabledInClaude: enabled[id] !== false,
      });
    }
  }
  const taken = new Set(plugins.map((p) => p.name));
  return [...plugins, ...syncedPlugins(home, settings.syncClaudeAiPlugins !== false, taken)];
}
