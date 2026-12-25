import type { ProjectDto } from '@10db/contracts';
import { Stack, Switch, Textarea, TextInput } from '@mantine/core';
import { AreaKindField } from './area-kind-field';
import { areaDraft, areaOf, EMPTY_AREA, lines } from './list-drafts';
import { RowDraftAlerts, RowDrawer, useRowDraft } from './row-draft';
import { PathMeanings } from './table-cells';
import { useListPatch } from './use-list-patch';

type StoredArea = ProjectDto['areas'][number];

/**
 * An area to change, or a new one when `area` is null. Save sends the project's whole area list with
 * only this one changed; a refusal's words stay in the drawer.
 */
export function AreaDrawer({
  project,
  area,
  onClose,
  onDirty,
}: {
  readonly project: ProjectDto;
  readonly area: StoredArea | null;
  readonly onClose: () => void;
  /** Told whether the draft differs from the row as it was opened. */
  readonly onDirty: (dirty: boolean) => void;
}) {
  const { save, saving, problem, clear } = useListPatch(project);
  const { draft, change, place, showLatest, alerts, gone, changed } = useRowDraft({
    rows: project.areas,
    row: area,
    empty: EMPTY_AREA,
    toDraft: areaDraft,
    problem,
    clear,
    onDirty,
  });
  const submit = () => {
    const next = areaOf(draft);
    // A catch-all is the only one, so choosing it here lets go of the old one.
    const others = project.areas.map((a) =>
      next.catchAll === true && a.catchAll === true ? { ...a, catchAll: false } : a,
    );
    const index = place();
    if (index === null) return;
    save(
      {
        areas: area === null ? [...others, next] : others.map((a, i) => (i === index ? next : a)),
      },
      onClose,
      next.name,
    );
  };
  return (
    <RowDrawer
      noun="Area"
      name={area === null ? null : area.name}
      saving={saving}
      onSave={submit}
      onClose={onClose}
    >
      <TextInput
        label="Name"
        description="What tasks call this area."
        aria-label="Area name"
        placeholder="backend"
        data-autofocus
        value={draft.name}
        onChange={(e) => {
          change({ name: e.currentTarget.value });
        }}
      />
      <Stack gap={6}>
        <Textarea
          label="Paths"
          aria-label="Area paths"
          placeholder={'apps/api/**\napps/api/.*'}
          description="The files it holds, one pattern per line."
          autosize
          minRows={3}
          styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
          value={draft.paths}
          onChange={(e) => {
            change({ paths: e.currentTarget.value });
          }}
        />
        <PathMeanings paths={lines(draft.paths)} />
      </Stack>
      <AreaKindField
        name={draft.name}
        role={draft.role}
        route={draft.route}
        label={draft.label}
        onChange={change}
      />
      <Switch
        aria-label="Area is the catch-all"
        label="Catch-All"
        description="Also holds every file no other area holds, such as a new app or folder. Only one area can."
        checked={draft.catchAll}
        onChange={(e) => {
          change({ catchAll: e.currentTarget.checked });
        }}
      />
      <RowDraftAlerts
        ref={alerts}
        noun="area"
        changed={changed}
        gone={gone}
        problem={problem}
        onShowLatest={showLatest}
      />
    </RowDrawer>
  );
}
