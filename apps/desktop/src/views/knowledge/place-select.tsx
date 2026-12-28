import type { ProjectPartsDto, ProjectViewDto, TaggedRecord } from '@10db/contracts';
import { TreeSelect, type TreeSelectProps } from '@mantine/core';
import { useMemo, useState } from 'react';
import { ALL_RECORDS, GONE, isHeading, partFinder, placeNodes } from './knowledge-places';
import { useBelowParts } from './use-below-parts';

/** The tree of places as one field, found by name or by a pasted path, for where the tree itself has no room. */
export function PlaceSelect({
  project,
  tree,
  records,
  place,
  onPlace,
  ...field
}: {
  readonly project: ProjectViewDto;
  readonly tree: ProjectPartsDto;
  readonly records: readonly TaggedRecord[];
  readonly place: string;
  readonly onPlace: (place: string) => void;
} & Pick<
  TreeSelectProps,
  'label' | 'aria-label' | 'placeholder' | 'size' | 'comboboxProps' | 'w'
>) {
  const [query, setQuery] = useState('');
  const { below, open } = useBelowParts(project, query);
  const finds = useMemo(() => partFinder(project.repoPath), [project.repoPath]);
  return (
    <TreeSelect
      {...field}
      searchable
      clearable
      clearButtonProps={{ 'aria-label': 'Clear the part' }}
      filter={finds}
      onSearchChange={setQuery}
      nothingFoundMessage="Nothing by that name"
      defaultExpandedValues={[GONE]}
      onExpandedChange={open}
      maxDropdownHeight={280}
      data={placeNodes(tree, records, place, below)}
      value={place === ALL_RECORDS ? null : place}
      onChange={(next) => {
        if (next === null || !isHeading(next)) onPlace(next ?? ALL_RECORDS);
      }}
    />
  );
}
