import type { ProjectId } from '@10db/contracts';
import { getAppSetting, setAppSetting } from './settings';
import type { DbReader, WriteContext } from './store';

const key = (projectId: ProjectId): string => `friction.log.${projectId}`;

/** Whether 10db logs the project's friction: on until the builder turns it off. */
export function isFrictionLogOn(db: DbReader, projectId: ProjectId): boolean {
  return getAppSetting(db, key(projectId)) !== false;
}

export function setFrictionLogOn(ctx: WriteContext, projectId: ProjectId, on: boolean): void {
  setAppSetting(ctx, key(projectId), on);
}
