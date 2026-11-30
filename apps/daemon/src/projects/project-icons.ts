import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  NotFoundError,
  type ProjectDto,
  type ProjectIcon,
  type ProjectId,
  type TaskPictureKind,
} from '@10db/contracts';
import { countProjectsWithIcon, getProject, setProjectIcon } from '@10db/db';
import { keepPicture, keptPicturePath } from '../conversation';
import type { StateStore } from '../events';
import { checkProjectIcon } from './project-icon';

/** Projects' icons, kept in the data directory under their hash and shared by projects with the same one. */
export interface ProjectIcons {
  /** Checks and keeps the bytes as the project's icon; InvalidError when they are no icon. */
  set(projectId: ProjectId, bytes: Uint8Array): ProjectDto;
  /** Puts the initials back. */
  remove(projectId: ProjectId): ProjectDto;
  /** The icon's bytes; NotFoundError when the project has none or its file is gone. */
  read(projectId: ProjectId): {
    readonly bytes: Uint8Array<ArrayBuffer>;
    readonly mediaType: TaskPictureKind;
  };
}

const isMissingFile = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

export function createProjectIcons(deps: {
  readonly dataDir: string;
  readonly state: StateStore;
}): ProjectIcons {
  const dir = join(deps.dataDir, 'project-icons');
  const pathOf = (icon: ProjectIcon) => keptPicturePath(dir, icon.sha256, icon.mediaType);

  /** Writes the row, then drops the replaced file unless another project still shows it. */
  function swap(projectId: ProjectId, next: ProjectIcon | null): ProjectDto {
    const { previous, project } = deps.state.write((ctx) => ({
      previous: getProject(ctx.tx, projectId).icon,
      project: setProjectIcon(ctx, projectId, next),
    }));
    if (
      previous !== null &&
      previous.sha256 !== next?.sha256 &&
      countProjectsWithIcon(deps.state.db, previous.sha256) === 0
    )
      rmSync(pathOf(previous), { force: true });
    return project;
  }

  return {
    set(projectId, bytes) {
      getProject(deps.state.db, projectId);
      const icon = checkProjectIcon(bytes);
      const kept = keepPicture(dir, icon);
      return swap(projectId, { sha256: kept.sha256, mediaType: icon.mediaType });
    },
    remove: (projectId) => swap(projectId, null),
    read(projectId) {
      const { icon } = getProject(deps.state.db, projectId);
      if (icon === null) throw new NotFoundError('project icon', projectId);
      try {
        return { bytes: readFileSync(pathOf(icon)), mediaType: icon.mediaType };
      } catch (error) {
        // An icon removed from the data directory by hand is gone, not a fault of the daemon.
        if (isMissingFile(error)) throw new NotFoundError('project icon', projectId);
        throw error;
      }
    },
  };
}
