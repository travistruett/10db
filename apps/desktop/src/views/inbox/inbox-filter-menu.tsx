import { InboxKind, InboxOutcome } from '@10db/contracts';
import { ActionIcon, Indicator, Menu } from '@mantine/core';
import { IconCheck, IconFilter } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useProjects } from '../../daemon/queries';
import { OUTCOME_LABELS } from './inbox-row-item';
import {
  filtersSet,
  InboxSince,
  InboxTab,
  withFilter,
  withoutFilters,
  type InboxSearch,
} from './inbox-search';
import { KIND_LABELS } from './permission-labels';

const SINCE_LABELS: Readonly<Record<InboxSince, string>> = {
  [InboxSince.Day]: 'Today',
  [InboxSince.Week]: 'Last 7 Days',
  [InboxSince.Month]: 'Last 30 Days',
};

/** One choice of a filter, a check on the right when it is the chosen one. */
function Choice({
  label,
  checked,
  onChoose,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onChoose: () => void;
}): ReactNode {
  return (
    <Menu.Item
      aria-current={checked ? true : undefined}
      rightSection={checked ? <IconCheck size={14} /> : null}
      onClick={onChoose}
    >
      {label}
    </Menu.Item>
  );
}

/** One filter: "any", which removes it from the URL, then each value it can take. */
function FilterGroup<K extends 'project' | 'kind' | 'outcome' | 'since'>({
  label,
  anyLabel,
  filter,
  choices,
  search,
  onChange,
}: {
  readonly label: string;
  readonly anyLabel: string;
  readonly filter: K;
  readonly choices: readonly {
    readonly value: NonNullable<InboxSearch[K]>;
    readonly label: string;
  }[];
  readonly search: InboxSearch;
  readonly onChange: (next: InboxSearch) => void;
}): ReactNode {
  const choose = (value: InboxSearch[K] | null): void => {
    onChange(withFilter(search, filter, value));
  };
  return (
    <div role="group" aria-label={label}>
      <Menu.Label>{label}</Menu.Label>
      <Choice
        label={anyLabel}
        checked={search[filter] === undefined}
        onChoose={() => {
          choose(null);
        }}
      />
      {choices.map((choice) => (
        <Choice
          key={choice.value}
          label={choice.label}
          checked={search[filter] === choice.value}
          onChoose={() => {
            choose(choice.value);
          }}
        />
      ))}
    </div>
  );
}

/**
 * The panel's Filter menu: the project, the kind of card, which an update has none of, and how and when a card
 * closed (Resolved). Each choice goes to the URL, and a dot on the button says a filter is set.
 */
export function InboxFilterMenu({
  tab,
  search,
  onChange,
}: {
  readonly tab: InboxTab;
  readonly search: InboxSearch;
  readonly onChange: (next: InboxSearch) => void;
}): ReactNode {
  const projects = useProjects().data ?? [];
  return (
    <Menu position="bottom-end" width={220} withinPortal>
      <Menu.Target>
        <ActionIcon variant="subtle" color="gray" size={28} aria-label="Filter">
          <Indicator size={7} offset={-2} disabled={!filtersSet(search)}>
            <IconFilter size={16} stroke={1.6} />
          </Indicator>
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown mah={420} style={{ overflowY: 'auto' }}>
        <FilterGroup
          label="Project"
          anyLabel="All Projects"
          filter="project"
          choices={projects.map((project) => ({ value: project.id, label: project.name }))}
          search={search}
          onChange={onChange}
        />
        {tab === InboxTab.Updates ? null : (
          <>
            <Menu.Divider />
            <FilterGroup
              label="Kind"
              anyLabel="Any Kind"
              filter="kind"
              choices={Object.values(InboxKind).map((kind) => ({
                value: kind,
                label: KIND_LABELS[kind],
              }))}
              search={search}
              onChange={onChange}
            />
          </>
        )}
        {tab === InboxTab.Resolved ? (
          <>
            <Menu.Divider />
            <FilterGroup
              label="Outcome"
              anyLabel="Any Outcome"
              filter="outcome"
              choices={Object.values(InboxOutcome).map((outcome) => ({
                value: outcome,
                label: OUTCOME_LABELS[outcome],
              }))}
              search={search}
              onChange={onChange}
            />
            <Menu.Divider />
            <FilterGroup
              label="When"
              anyLabel="Any Time"
              filter="since"
              choices={Object.values(InboxSince).map((since) => ({
                value: since,
                label: SINCE_LABELS[since],
              }))}
              search={search}
              onChange={onChange}
            />
          </>
        ) : null}
        <Menu.Divider />
        <Menu.Item
          disabled={!filtersSet(search)}
          onClick={() => {
            onChange(withoutFilters(search));
          }}
        >
          Clear Filters
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
