import {
  PROJECT_ICON_KINDS,
  PROJECT_ICON_MAX_BYTES,
  PROJECT_ICON_REFUSAL,
  type ProjectDto,
} from '@10db/contracts';
import { Button, FileButton, Group, Text } from '@mantine/core';
import { useRef, useState } from 'react';
import { useRemoveProjectIcon, useSetProjectIcon } from '../../daemon/project-icon-queries';
import { ProjectTile } from '../../shell/project-tile';
import { SettingRow } from './setting-row';

/** What the file picker offers; the window and the daemon check the file again either way. */
const ACCEPT = PROJECT_ICON_KINDS.join(',');

/** A file the window takes as an icon: one of the kinds, within the cap. */
const fitsIcon = (file: File): boolean =>
  PROJECT_ICON_KINDS.some((kind) => kind === file.type) && file.size <= PROJECT_ICON_MAX_BYTES;

/** Icon: the project's tile as it shows everywhere, with Upload Icon and, once one is set, Remove. */
export function ProjectIconRow({ project }: { readonly project: ProjectDto }) {
  const upload = useSetProjectIcon(project.id);
  const remove = useRemoveProjectIcon(project.id);
  const reset = useRef<() => void>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const error = refused ?? upload.error?.message ?? remove.error?.message ?? null;
  const pick = (file: File | null): void => {
    // Cleared each time, so picking the same file again still fires.
    reset.current?.();
    if (file === null) return;
    upload.reset();
    remove.reset();
    if (!fitsIcon(file)) {
      setRefused(PROJECT_ICON_REFUSAL);
      return;
    }
    setRefused(null);
    upload.mutate(file);
  };
  return (
    <SettingRow
      label="Icon"
      description="Shown on the project's tile in place of its initials. PNG, JPEG or WebP, up to 256 KB."
      {...(error === null
        ? {}
        : {
            below: (
              <Text size="xs" c="red" role="alert">
                {error}
              </Text>
            ),
          })}
    >
      <Group justify="flex-end" gap="sm" wrap="nowrap">
        <ProjectTile name={project.name} projectId={project.id} size={40} />
        <FileButton onChange={pick} accept={ACCEPT} resetRef={reset}>
          {(props) => (
            <Button variant="default" loading={upload.isPending} {...props}>
              Upload Icon
            </Button>
          )}
        </FileButton>
        {project.icon === null ? null : (
          <Button
            variant="subtle"
            color="gray"
            loading={remove.isPending}
            onClick={() => {
              setRefused(null);
              upload.reset();
              remove.mutate();
            }}
          >
            Remove
          </Button>
        )}
      </Group>
    </SettingRow>
  );
}
