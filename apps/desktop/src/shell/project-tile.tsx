import type { ProjectId } from '@10db/contracts';
import { Avatar } from '@mantine/core';
import { useProjectIcon } from '../daemon/project-icon-queries';
import { useProjects } from '../daemon/queries';

/**
 * A project's mark, so it reads the same wherever the project is named: its uploaded icon when it has
 * one, else its name's first two letters. A tile named by its name alone always shows the letters.
 */
export function ProjectTile({
  name,
  projectId,
  size = 24,
}: {
  readonly name: string;
  readonly projectId?: ProjectId | undefined;
  readonly size?: number;
}) {
  const projects = useProjects();
  const icon =
    projectId === undefined ? null : (projects.data?.find((p) => p.id === projectId)?.icon ?? null);
  const src = useProjectIcon(projectId, icon).data;
  return (
    <Avatar
      size={size}
      radius="sm"
      color="blue"
      variant="filled"
      aria-hidden="true"
      // Mantine's avatar fills the tile with the picture (object-fit cover) and keeps the rounding.
      src={icon === null ? null : (src ?? null)}
      {...(size < 20 ? { fz: 8 } : {})}
    >
      {name.slice(0, 2).toUpperCase()}
    </Avatar>
  );
}
