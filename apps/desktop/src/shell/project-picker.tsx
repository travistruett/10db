import type { ProjectViewDto } from '@10db/contracts';
import { Box, Checkbox, Combobox, Group, InputBase, Text, useCombobox } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import {
  ALL_PROJECTS,
  pickChecked,
  whereFindingsGo,
  type CheckedAgainst,
} from '../views/radar/check-against';
import { ProjectTile } from './project-tile';
import classes from './rail.module.css';

/** A home-relative path reads shorter, and the home folder is the same on every row. */
export const tildePath = (path: string) => path.replace(/^\/Users\/[^/]+/u, '~');

/**
 * The inside of a project dropdown: a "Find a project" search, then a row per project (its tile, name and path),
 * then an optional footer. It sits inside a `Combobox.Dropdown`, whose store the caller owns; closing the
 * dropdown unmounts it, so the search starts empty each time.
 */
export function ProjectPickerBody({
  projects,
  isActive,
  checkboxes = false,
  firstRow,
  rowTrail,
  footer,
}: {
  readonly projects: readonly ProjectViewDto[];
  /** Whether a row is the current pick: tinted, or ticked when `checkboxes` is on. */
  readonly isActive: (value: string) => boolean;
  readonly checkboxes?: boolean;
  /** A row before the projects, e.g. All projects; it is hidden by a search that does not match it. */
  readonly firstRow?: { readonly value: string; readonly label: string };
  /** Something at the end of a project's row, e.g. a gear. */
  readonly rowTrail?: (project: ProjectViewDto) => ReactNode;
  readonly footer?: ReactNode;
}) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const shown = projects.filter(
    (p) =>
      p.name.toLowerCase().includes(query) || tildePath(p.repoPath).toLowerCase().includes(query),
  );
  const first = firstRow?.label.toLowerCase().includes(query) === true ? firstRow : undefined;
  return (
    <>
      <Combobox.Search
        value={search}
        onChange={(event) => {
          setSearch(event.currentTarget.value);
        }}
        placeholder="Find a project"
        aria-label="Find a project"
      />
      <Combobox.Options mah={240} style={{ overflowY: 'auto' }}>
        {shown.length === 0 && first === undefined ? (
          <Combobox.Empty>No project matches</Combobox.Empty>
        ) : (
          <>
            {first !== undefined ? (
              <Combobox.Option
                value={first.value}
                active={isActive(first.value)}
                className={classes['projectOption']}
              >
                <Group gap="sm" wrap="nowrap">
                  {checkboxes ? (
                    <Checkbox
                      checked={isActive(first.value)}
                      readOnly
                      tabIndex={-1}
                      aria-hidden
                      style={{ pointerEvents: 'none' }}
                    />
                  ) : null}
                  <Text size="sm" fw={500}>
                    {first.label}
                  </Text>
                </Group>
              </Combobox.Option>
            ) : null}
            {shown.map((p) => (
              <Combobox.Option
                value={p.id}
                key={p.id}
                active={isActive(p.id)}
                className={classes['projectOption']}
              >
                <Group gap="sm" wrap="nowrap">
                  {checkboxes ? (
                    <Checkbox
                      checked={isActive(p.id)}
                      readOnly
                      tabIndex={-1}
                      aria-hidden
                      style={{ pointerEvents: 'none' }}
                    />
                  ) : null}
                  <ProjectTile name={p.name} projectId={p.id} />
                  <Box flex={1} miw={0}>
                    <Text size="sm" fw={500}>
                      {p.name}
                    </Text>
                    <Text size="xs" c="dimmed" ff="monospace" truncate>
                      {tildePath(p.repoPath)}
                    </Text>
                  </Box>
                  {rowTrail?.(p)}
                </Group>
              </Combobox.Option>
            ))}
          </>
        )}
      </Combobox.Options>
      {footer}
    </>
  );
}

/**
 * A form's project field: what is checked as a button the height of an input (the tiles of the picked projects,
 * then "10db", "2 projects" or "All projects"), over a multi-select dropdown with All
 * projects first. The rules are `check-against.ts`'s, and the field never goes empty: unticking the last one
 * keeps it.
 */
export function ProjectsField({
  projects,
  value,
  onChange,
  onCard = false,
  ariaLabel = 'Projects',
  onBlur,
}: {
  readonly projects: readonly ProjectViewDto[];
  readonly value: CheckedAgainst;
  readonly onChange: (next: CheckedAgainst) => void;
  /** On a card of the input's own colour, the button takes the page's colour so its edge still shows. */
  readonly onCard?: boolean;
  readonly ariaLabel?: string;
  readonly onBlur?: () => void;
}) {
  const combobox = useCombobox({
    onDropdownClose: () => {
      combobox.resetSelectedOption();
      onBlur?.();
    },
    onDropdownOpen: () => {
      combobox.focusSearchInput();
    },
  });
  const all = value.includes(ALL_PROJECTS);
  const picked = all ? [] : projects.filter((p) => value.includes(p.id));
  const [only] = picked;
  const label = all
    ? 'All projects'
    : picked.length === 1 && only !== undefined
      ? only.name
      : picked.length === 0
        ? 'Pick a project'
        : `${String(picked.length)} projects`;
  return (
    <Combobox
      store={combobox}
      width={320}
      position="bottom-start"
      onOptionSubmit={(next) => {
        const before = value;
        const toggled = before.includes(next)
          ? before.filter((v) => v !== next)
          : [...before, next];
        const after = pickChecked(before, toggled);
        // The field never goes empty: unticking the last project keeps it.
        if (after.length > 0) onChange(after);
      }}
    >
      <Combobox.Target targetType="button">
        <InputBase
          component="button"
          type="button"
          size="sm"
          {...(onCard ? { styles: { input: { background: 'var(--mantine-color-body)' } } } : {})}
          pointer
          aria-label={ariaLabel}
          rightSection={<IconChevronDown size={12} stroke={1.8} aria-hidden />}
          rightSectionPointerEvents="none"
          onClick={() => {
            combobox.toggleDropdown();
          }}
        >
          <Group gap={6} wrap="nowrap">
            {picked.slice(0, 3).map((p) => (
              <ProjectTile key={p.id} name={p.name} projectId={p.id} size={20} />
            ))}
            <Text size="sm" fw={500} truncate>
              {label}
            </Text>
          </Group>
        </InputBase>
      </Combobox.Target>
      <Combobox.Dropdown>
        <ProjectPickerBody
          projects={projects}
          checkboxes
          isActive={(v) => value.includes(v)}
          firstRow={{ value: ALL_PROJECTS, label: 'All projects' }}
          footer={
            <Combobox.Footer p="sm">
              <Text size="xs" c="dimmed">
                {whereFindingsGo(value, projects)}
              </Text>
            </Combobox.Footer>
          }
        />
      </Combobox.Dropdown>
    </Combobox>
  );
}
