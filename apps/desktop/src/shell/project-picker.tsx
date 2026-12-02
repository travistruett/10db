import type { ProjectViewDto } from '@10db/contracts';
import { Box, Checkbox, Combobox, Group, InputBase, Text, useCombobox } from '@mantine/core';
import { IconChevronDown, IconStack2 } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { ALL_PROJECTS, pickChecked, type CheckedAgainst } from '../views/radar/check-against';
import { ProjectTile } from './project-tile';
import classes from './rail.module.css';

/** A home-relative path reads shorter, and the home folder is the same on every row. */
export const tildePath = (path: string) => path.replace(/^\/Users\/[^/]+/u, '~');

/** All projects' mark: a project tile's size, so every name in the dropdown lines up. */
const ROW_TILE = 24;

/**
 * A row's tick. With `onToggle` a press on it adds or drops the row without picking it alone, and the dropdown
 * stays open; without, it only shows the row's state and a press goes to the row.
 */
function Tick({
  checked,
  label,
  value,
  onToggle,
}: {
  readonly checked: boolean;
  readonly label: string;
  readonly value: string;
  readonly onToggle: ((value: string) => void) | undefined;
}) {
  if (onToggle === undefined)
    return (
      <Checkbox
        checked={checked}
        readOnly
        tabIndex={-1}
        aria-hidden
        style={{ pointerEvents: 'none' }}
      />
    );
  return (
    <Checkbox
      checked={checked}
      readOnly
      tabIndex={-1}
      aria-label={checked ? `Drop ${label}` : `Add ${label}`}
      // The option picks on its own press: the tick's press stops here so it only adds or drops.
      onMouseDown={(event) => {
        event.stopPropagation();
        event.preventDefault();
      }}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(value);
      }}
      styles={{ input: { cursor: 'pointer' } }}
    />
  );
}

/**
 * The inside of a project dropdown: a "Find a project" search, then a row per project (its tile, its name and,
 * unless `paths` is off, its path), then an optional footer. It sits inside a `Combobox.Dropdown`, whose store the caller owns; closing the
 * dropdown unmounts it, so the search starts empty each time.
 */
export function ProjectPickerBody({
  projects,
  isActive,
  checkboxes = false,
  firstRow,
  rowTrail,
  footer,
  paths = true,
  onToggle,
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
  /** Each project's folder under its name; a short list the builder knows by name reads better without. */
  readonly paths?: boolean;
  /** With `checkboxes`: a press on a row's tick adds or drops it, where a press on the row picks only it. */
  readonly onToggle?: (value: string) => void;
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
                    <Tick
                      checked={isActive(first.value)}
                      label={first.label}
                      value={first.value}
                      onToggle={onToggle}
                    />
                  ) : null}
                  <Box
                    w={ROW_TILE}
                    h={ROW_TILE}
                    style={{
                      display: 'grid',
                      placeItems: 'center',
                      borderRadius: 6,
                      background: 'var(--mantine-color-default-hover)',
                      flex: 'none',
                    }}
                    aria-hidden
                  >
                    <IconStack2 size={14} stroke={1.5} />
                  </Box>
                  <Text size="sm" fw={500}>
                    {first.label}
                  </Text>
                </Group>
              </Combobox.Option>
            ) : null}
            {first !== undefined && shown.length > 0 ? (
              <Box
                my={4}
                mx="xs"
                style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}
                aria-hidden
              />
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
                    <Tick
                      checked={isActive(p.id)}
                      label={p.name}
                      value={p.id}
                      onToggle={onToggle}
                    />
                  ) : null}
                  <ProjectTile name={p.name} projectId={p.id} />
                  <Box flex={1} miw={0}>
                    <Text size="sm" fw={500} truncate>
                      {p.name}
                    </Text>
                    {paths ? (
                      <Text size="xs" c="dimmed" ff="monospace" truncate>
                        {tildePath(p.repoPath)}
                      </Text>
                    ) : null}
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

/** The field's width: room for a long project name, and the same whichever is picked. */
const FIELD_WIDTH = 220;

/**
 * A form's project field: what is checked as a button the height of an input (the tiles of the picked projects,
 * then "10db", "2 projects" or "All projects"), over a dropdown with All projects first. A press on a row picks
 * only that one and closes; a press on its tick adds it to the others. The rules are `check-against.ts`'s, and
 * the field never goes empty: dropping the last one keeps it.
 */
export function ProjectsField({
  projects,
  value,
  onChange,
  onCard = false,
  ariaLabel = 'Projects',
  width = FIELD_WIDTH,
  onBlur,
}: {
  readonly projects: readonly ProjectViewDto[];
  readonly value: CheckedAgainst;
  readonly onChange: (next: CheckedAgainst) => void;
  /** On a card of the input's own colour, the button takes the page's colour so its edge still shows. */
  readonly onCard?: boolean;
  readonly ariaLabel?: string;
  /** A set width, so the field doesn't grow and shrink with the name it shows; null lets a form's column set it. */
  readonly width?: number | null;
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
        onChange([next]);
        combobox.closeDropdown();
      }}
    >
      <Combobox.Target targetType="button">
        <InputBase
          component="button"
          type="button"
          {...(width === null ? {} : { w: width })}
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
          paths={false}
          onToggle={(next) => {
            const toggled = value.includes(next)
              ? value.filter((v) => v !== next)
              : [...value, next];
            const after = pickChecked(value, toggled);
            // The field never goes empty: dropping the last one keeps it.
            if (after.length > 0) onChange(after);
          }}
        />
      </Combobox.Dropdown>
    </Combobox>
  );
}
