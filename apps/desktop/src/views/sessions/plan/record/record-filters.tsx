import { Select, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import type { RecordNarrowing } from './record-paging';

// The filters the Record's tables hold in their headers: a search in the first column, and a choice
// (a state, a kind, a document) in the column it narrows. The daemon applies both.

/** The empty choice every filter starts on. */
export const ANY = '';

function SearchFilter({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (next: string) => void;
}) {
  return (
    <TextInput
      aria-label="Search"
      placeholder="Search"
      size="xs"
      w={240}
      data-autofocus
      maxLength={200}
      leftSection={<IconSearch size={14} stroke={1.5} />}
      value={value}
      onChange={(e) => {
        onChange(e.currentTarget.value.slice(0, 200));
      }}
    />
  );
}

function ChoiceFilter({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly onChange: (next: string) => void;
}) {
  return (
    <Select
      aria-label={label}
      size="xs"
      w={200}
      allowDeselect={false}
      checkIconPosition="right"
      // Inside the filter's popover: a dropdown in a portal would count as a click outside and close it.
      comboboxProps={{ withinPortal: false }}
      data={[{ value: ANY, label: `Any ${label}` }, ...options]}
      value={value}
      onChange={(next) => {
        onChange(next ?? ANY);
      }}
    />
  );
}

/** The fields of the column that holds the search. */
export const searchFilter = (
  narrowing: RecordNarrowing,
  onNarrow: (next: RecordNarrowing) => void,
) => ({
  filtering: narrowing.q.trim() !== '',
  filter: (
    <SearchFilter
      value={narrowing.q}
      onChange={(q) => {
        onNarrow({ ...narrowing, q });
      }}
    />
  ),
});

/** The fields of a column narrowed by a choice: `field` of the narrowing, one of `options`. */
export const choiceFilter = (
  field: 'state' | 'kind' | 'document',
  label: string,
  options: readonly { readonly value: string; readonly label: string }[],
  narrowing: RecordNarrowing,
  onNarrow: (next: RecordNarrowing) => void,
) => ({
  filtering: narrowing[field] !== ANY,
  filter: (
    <ChoiceFilter
      label={label}
      value={narrowing[field]}
      options={options}
      onChange={(value) => {
        onNarrow({ ...narrowing, [field]: value });
      }}
    />
  ),
});
