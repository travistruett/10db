import type { ProjectDto } from '@10db/contracts';
import { parse as parseToml } from 'smol-toml';
import { z } from 'zod';
import type { Git } from '../git';
import { isNodeSpec } from './node-range';

/** The node a project pins, and the file that says so, for a sentence. */
export interface NodePin {
  /** A version (`26.13.0`) or a range (`>=26 <27`). */
  readonly spec: string;
  readonly source: string;
}

/** The files that can pin node, in the order they win. */
export const NODE_PIN_FILES = [
  'mise.toml',
  '.mise.toml',
  '.config/mise.toml',
  '.tool-versions',
  '.node-version',
  '.nvmrc',
  'package.json',
] as const;
export type NodePinFile = (typeof NODE_PIN_FILES)[number];

/** A file over this is not read: these are a few lines. */
const MAX_PIN_FILE_BYTES = 1_048_576;

const MiseVersion = z.union([
  z.string(),
  z.number().transform(String),
  z.object({ version: z.string() }).transform((tool) => tool.version),
]);
const MiseConfig = z.object({
  tools: z
    .object({
      node: z.union([MiseVersion, z.array(MiseVersion)]),
      nodejs: z.union([MiseVersion, z.array(MiseVersion)]),
    })
    .partial(),
});
const Manifest = z.object({ engines: z.object({ node: z.string() }).partial() });

/** A bare `v26.13.0` is `26.13.0`; ranges are left as written. */
const trimmed = (spec: string): string => spec.trim().replace(/^v(?=\d)/, '');

function miseSpec(text: string): string | null {
  const parsed = MiseConfig.safeParse(parseToml(text));
  if (!parsed.success) return null;
  const { node, nodejs } = parsed.data.tools;
  const version = node ?? nodejs;
  return (Array.isArray(version) ? version[0] : version) ?? null;
}

function toolVersionsSpec(text: string): string | null {
  for (const line of text.split('\n')) {
    const [name, version] = line.replace(/#.*/, '').trim().split(/\s+/);
    if ((name === 'node' || name === 'nodejs') && version !== undefined) return version;
  }
  return null;
}

function lineSpec(text: string): string | null {
  return (
    text
      .split('\n')
      .map((line) => line.replace(/#.*/, '').trim())
      .find((line) => line !== '') ?? null
  );
}

function enginesSpec(text: string): string | null {
  const parsed = Manifest.safeParse(JSON.parse(text));
  return parsed.success ? (parsed.data.engines.node ?? null) : null;
}

const READERS: Record<NodePinFile, (text: string) => string | null> = {
  'mise.toml': miseSpec,
  '.mise.toml': miseSpec,
  '.config/mise.toml': miseSpec,
  '.tool-versions': toolVersionsSpec,
  '.node-version': lineSpec,
  '.nvmrc': lineSpec,
  'package.json': enginesSpec,
};

/**
 * The node one folder's files pin: the first of them naming a version or range that can be decided
 * (`lts`, `latest`, `system` and the like pin nothing). `files` holds the text of each file the folder
 * has. A file that doesn't parse is passed over.
 */
export function nodePinFrom(files: Readonly<Partial<Record<NodePinFile, string>>>): NodePin | null {
  for (const name of NODE_PIN_FILES) {
    const text = files[name];
    if (text === undefined) continue;
    try {
      const spec = READERS[name](text);
      if (spec !== null && isNodeSpec(trimmed(spec))) return { spec: trimmed(spec), source: name };
    } catch {
      // Not valid TOML or JSON: it pins nothing.
    }
  }
  return null;
}

/**
 * The node the package pins, read from the base's committed files and never from a copy's working
 * tree, which a lane writes: the package's folder first, then the repository's root. Null when
 * nothing pins one that can be decided. Never throws.
 */
export async function readNodePin(
  git: Pick<Git, 'remoteTrackingCommit' | 'bytesAt'>,
  project: Pick<ProjectDto, 'repoPath' | 'baseBranch'>,
  packageDir: string,
): Promise<NodePin | null> {
  try {
    const commit = await git.remoteTrackingCommit(project.repoPath, project.baseBranch);
    if (commit === null) return null;
    for (const dir of packageDir === '.' ? ['.'] : [packageDir, '.']) {
      const files: Partial<Record<NodePinFile, string>> = {};
      for (const name of NODE_PIN_FILES) {
        const path = dir === '.' ? name : `${dir}/${name}`;
        const bytes = await git.bytesAt(project.repoPath, commit, path, MAX_PIN_FILE_BYTES);
        if (bytes !== null) files[name] = bytes.toString('utf8');
      }
      const pin = nodePinFrom(files);
      if (pin !== null) return dir === '.' ? pin : { ...pin, source: `${dir}/${pin.source}` };
    }
    return null;
  } catch {
    return null;
  }
}
