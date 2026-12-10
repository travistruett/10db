import type { ProjectId } from '@10db/contracts';
import { Select } from '@mantine/core';
import { useProjectBranches } from '../../daemon/branch-queries';
import { MONO_INPUT } from './project-fields-state';

/**
 * A branch of the project picked from its repository, origin's first, so a name is never typed (and
 * never autocorrected). The saved name stays a choice even when the repository no longer lists it.
 */
export function BranchSelect({
  projectId,
  label,
  value,
  error,
  onChange,
}: {
  readonly projectId: ProjectId;
  readonly label: string;
  readonly value: string;
  readonly error?: string | undefined;
  readonly onChange: (branch: string) => void;
}) {
  const branches = useProjectBranches(projectId);
  const names = (branches.data?.branches ?? []).map((branch) => branch.name);
  const data = value === '' || names.includes(value) ? names : [value, ...names];
  return (
    <Select
      aria-label={label}
      searchable
      allowDeselect={false}
      checkIconPosition="right"
      nothingFoundMessage={branches.isPending ? 'Reading branches…' : 'No branch by that name'}
      styles={MONO_INPUT}
      data={[...new Set(data)]}
      value={value === '' ? null : value}
      error={error}
      onChange={(branch) => {
        if (branch !== null) onChange(branch);
      }}
    />
  );
}
