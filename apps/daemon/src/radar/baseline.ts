import type { ProjectDto } from '@10db/contracts';
import type { Git } from '../git';

// What a Radar run is told of each project it reads, taken from HEAD in the object store so a lane writing
// the checkout cannot change it and no link is followed.

/** The most of one file a baseline keeps. */
const FILE_BYTES = 12_000;
/** The most a project's baseline holds in all. */
const BASELINE_BYTES = 40_000;
/** The root files whose text tells the run what the project is. */
const ROOT_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  'package.json',
  'pyproject.toml',
  'Cargo.toml',
  '.mcp.json',
  '.codex/config.toml',
] as const;
/** The most top-level folders listed. */
const FOLDERS_LISTED = 60;

export interface ProjectBaseline {
  readonly projectId: ProjectDto['id'];
  readonly name: string;
  readonly files: readonly {
    readonly path: string;
    readonly text: string;
    readonly cut: boolean;
  }[];
  readonly folders: readonly string[];
}

/** Reads a project's baseline. A project git can't read has an empty one: the run still starts. */
export async function collectBaseline(
  git: Pick<Git, 'fileAt' | 'folderAt'>,
  project: Pick<ProjectDto, 'id' | 'name' | 'repoPath'>,
): Promise<ProjectBaseline> {
  const files: { path: string; text: string; cut: boolean }[] = [];
  let used = 0;
  try {
    for (const path of ROOT_FILES) {
      if (used >= BASELINE_BYTES) break;
      // A file over the cap is read as far as the cap, by asking for a larger read and cutting it here.
      const found = await git.fileAt(project.repoPath, 'HEAD', path, FILE_BYTES * 8);
      if (found.kind !== 'file') continue;
      const cut = found.text.length > FILE_BYTES;
      const text = cut ? found.text.slice(0, FILE_BYTES) : found.text;
      used += text.length;
      files.push({ path, text, cut });
    }
    const root = await git.folderAt(project.repoPath, 'HEAD', '');
    return {
      projectId: project.id,
      name: project.name,
      files,
      folders: root.folders.slice(0, FOLDERS_LISTED),
    };
  } catch {
    return { projectId: project.id, name: project.name, files, folders: [] };
  }
}

/** A baseline as the first message carries it. */
export function renderBaseline(baseline: ProjectBaseline): string {
  const parts = [`### ${baseline.name} (project id ${baseline.projectId})`];
  if (baseline.folders.length > 0) parts.push(`Top-level folders: ${baseline.folders.join(', ')}`);
  for (const file of baseline.files)
    parts.push(`File ${file.path}${file.cut ? ' (cut)' : ''}:\n\`\`\`\n${file.text}\n\`\`\``);
  if (baseline.files.length === 0 && baseline.folders.length === 0)
    parts.push('No committed files could be read for this project.');
  return parts.join('\n\n');
}
