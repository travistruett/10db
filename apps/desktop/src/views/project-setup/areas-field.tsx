import {
  ActionIcon,
  Button,
  Checkbox,
  Group,
  Loader,
  Menu,
  Paper,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { IconGitMerge, IconTrash } from '@tabler/icons-react';
import {
  addDraft,
  draftProblems,
  mergeDrafts,
  removeDraft,
  setCatchAll,
  setGlobs,
  setName,
  setRole,
  type AreaDraft,
} from './area-drafts';
import { AreaRoleFields } from '../settings/area-role-fields';
import { MONO_INPUT } from '../settings/project-fields-state';

export interface AreasFieldProps {
  /** Null while the daemon is still looking at the repository. */
  readonly drafts: readonly AreaDraft[] | null;
  /** Said above the list: why these areas are what is offered. */
  readonly note: string | null;
  readonly onChange: (drafts: AreaDraft[]) => void;
}

/**
 * The areas a new project starts with, proposed from the repository, for the builder to rename,
 * merge, remove and add to. Tasks in different areas can run side by side.
 */
export function AreasField({ drafts, note, onChange }: AreasFieldProps) {
  if (drafts === null) {
    return (
      <Stack gap={2} role="status">
        <Group gap="xs">
          <Loader size="xs" />
          <Text size="sm" c="dimmed">
            Looking for the areas of this repository…
          </Text>
        </Group>
        <Text size="xs" c="dimmed">
          You can create the project now with one area covering every file, and split it later.
        </Text>
      </Stack>
    );
  }
  const problems = draftProblems(drafts);
  return (
    <Stack gap="xs">
      <div>
        <Text fw={500} size="sm">
          Areas
        </Text>
        <Text size="sm" c="dimmed">
          Tasks that work in different areas can run at the same time. Each area lists the files it
          holds, one glob to a line. A file that no area holds belongs to the catch-all area, if
          there is one.
        </Text>
        {note === null ? null : (
          <Text size="sm" c="dimmed">
            {note}
          </Text>
        )}
      </div>
      {drafts.map((draft, index) => {
        const row = problems.rows.get(draft.key);
        const others = drafts.filter((d) => d.key !== draft.key);
        const label = draft.name.trim() === '' ? `area ${String(index + 1)}` : draft.name.trim();
        return (
          <Paper
            key={draft.key}
            withBorder
            p="sm"
            radius="md"
            role="group"
            aria-label={`Area ${String(index + 1)}`}
          >
            <Stack gap="xs">
              <Group align="flex-start" wrap="nowrap" gap="sm">
                <TextInput
                  aria-label={`Area ${String(index + 1)} name`}
                  placeholder="name"
                  w={180}
                  styles={MONO_INPUT}
                  value={draft.name}
                  error={row?.name}
                  onChange={(e) => {
                    onChange(setName(drafts, draft.key, e.currentTarget.value));
                  }}
                />
                <Textarea
                  aria-label={`Area ${String(index + 1)} globs`}
                  placeholder="apps/web/**"
                  autosize
                  minRows={1}
                  maxRows={6}
                  style={{ flex: 1 }}
                  styles={MONO_INPUT}
                  value={draft.globs}
                  error={row?.globs}
                  onChange={(e) => {
                    onChange(setGlobs(drafts, draft.key, e.currentTarget.value));
                  }}
                />
                <Menu position="bottom-end" disabled={others.length === 0}>
                  <Menu.Target>
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      aria-label={`Merge ${label}`}
                      disabled={others.length === 0}
                    >
                      <IconGitMerge size={16} />
                    </ActionIcon>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Label>Merge Into</Menu.Label>
                    {others.map((other) => (
                      <Menu.Item
                        key={other.key}
                        onClick={() => {
                          onChange(mergeDrafts(drafts, draft.key, other.key));
                        }}
                      >
                        {other.name.trim() === '' ? 'Unnamed area' : other.name.trim()}
                      </Menu.Item>
                    ))}
                  </Menu.Dropdown>
                </Menu>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  aria-label={`Remove ${label}`}
                  onClick={() => {
                    onChange(removeDraft(drafts, draft.key));
                  }}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
              <Checkbox
                size="xs"
                aria-label={`Area ${String(index + 1)} is the catch-all`}
                label="Catch-all: holds every file no other area holds, such as a new package or folder. Only one area can be."
                checked={draft.catchAll}
                onChange={(e) => {
                  onChange(setCatchAll(drafts, draft.key, e.currentTarget.checked));
                }}
              />
              <AreaRoleFields
                index={index + 1}
                role={draft.role}
                route={draft.route}
                routeError={row?.route}
                onChange={(next) => {
                  onChange(setRole(drafts, draft.key, next));
                }}
              />
              {draft.reason === '' ? null : (
                <Text size="xs" c="dimmed">
                  {draft.reason}
                </Text>
              )}
            </Stack>
          </Paper>
        );
      })}
      {problems.whole === null ? null : (
        <Text size="sm" c="red" role="alert">
          {problems.whole}
        </Text>
      )}
      <Group>
        <Button
          size="compact-sm"
          variant="default"
          onClick={() => {
            onChange(addDraft(drafts));
          }}
        >
          Add Area
        </Button>
      </Group>
    </Stack>
  );
}
