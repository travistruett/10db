import { PackageJsonFields } from '@10db/contracts';
import type { ProjectDto } from '@10db/contracts';
import type { Git } from '../git';

/** A `package.json` over this is not read: a manifest is a few kilobytes. */
const MAX_MANIFEST_BYTES = 1_048_576;

/**
 * The exact pnpm (`10.25.0`) the package's `packageManager` field pins, read from the base's committed
 * `package.json` and never from a copy's working tree, which a lane writes. Null when the field names no
 * pnpm or the file can't be read. Never throws.
 */
export async function readPnpmPin(
  git: Pick<Git, 'remoteTrackingCommit' | 'bytesAt'>,
  project: Pick<ProjectDto, 'repoPath' | 'baseBranch'>,
  packageDir: string,
): Promise<string | null> {
  try {
    const commit = await git.remoteTrackingCommit(project.repoPath, project.baseBranch);
    if (commit === null) return null;
    const path = packageDir === '.' ? 'package.json' : `${packageDir}/package.json`;
    const bytes = await git.bytesAt(project.repoPath, commit, path, MAX_MANIFEST_BYTES);
    if (bytes === null) return null;
    const parsed = PackageJsonFields.safeParse(JSON.parse(bytes.toString('utf8')));
    if (!parsed.success) return null;
    return /^pnpm@(\d+\.\d+\.\d+)(?:\+\S*)?$/.exec(parsed.data.packageManager ?? '')?.[1] ?? null;
  } catch {
    return null;
  }
}
