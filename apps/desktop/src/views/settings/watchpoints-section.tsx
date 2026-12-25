import { hasChangeClassifier, WatchpointLoudness } from '@10db/contracts';
import type { ProjectDto, ProjectWatchpointEntry, Watchpoint } from '@10db/contracts';
import { Alert, Button, Stack, Text } from '@mantine/core';
import { IconEye } from '@tabler/icons-react';
import { useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import {
  useProjectWatchpoints,
  useSetProjectWatchpoints,
  useWatchpointCoverage,
  useWatchpointCost,
  useYourWatchpoints,
} from '../../daemon/watchpoint-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { EmptyState } from '../../shell/empty-state';
import { usePageGuide } from '../../shell/page-guide';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { LibraryItems } from './all-watchpoints-section';
import { SettingsSectionKey } from './sections';
import { SettingsPageHeader } from './settings-page';
import { SplitButton, SplitButtonLoading } from './split-button';
import { Pill } from './table-cells';
import { settingsSearch, watchpointFocus } from './focus-target';
import { WatchpointDrawer } from './watchpoint-drawer';
import { refusal, useJustAdded, useWatchpointEditing } from './watchpoint-editing';
import {
  pickedChoice,
  coverageLookup,
  isOffHere,
  isOverride,
  keysInUse,
  projectRows,
  withChoice,
  withItem,
  withoutKey,
  type ProjectRow,
} from './watchpoint-lists';
import { OFF_RUNG } from './watchpoint-ladder';
import { FaderLevel } from './watchpoint-fader';
import {
  useSortByLoudness,
  WATCHPOINT_LOADING_COLUMNS,
  WatchpointTable,
  type WatchpointTableRow,
} from './watchpoint-table';
import { WATCHPOINTS_GUIDE, WatchpointsGuide, WhenItMatchesHelp } from './watchpoints-guide';

/** Where a save from the drawer lands, for one of yours: a copy for this project, which turns an Off one on. */
function noteFor(row: ProjectRow): string {
  return isOffHere(row)
    ? 'Saving turns it on in this project, with your changes.'
    : 'Changes apply to this project only.';
}

/** A project's own watchpoint is removed, not turned off. */
const OFF_OWN_ROW = 'Remove a watchpoint of this project to stop watching it.';

/** What applies in a project: your watchpoints as it has them, then its own. It never changes your list. */
export function WatchpointsSection({ project }: { readonly project: ProjectDto }) {
  const yours = useYourWatchpoints();
  const here = useProjectWatchpoints(project.id);
  const costs = useWatchpointCost(project.id).data;
  const countFor = coverageLookup(useWatchpointCoverage(project.id));
  const added = useJustAdded();
  const set = useSetProjectWatchpoints(project.id);
  const edit = useWatchpointEditing<ProjectRow>((row) => row.shown.label);
  const [removing, setRemoving] = useState<ProjectRow | null>(null);
  const guide = usePageGuide(WATCHPOINTS_GUIDE);
  const [sorted, setSorted] = useSortByLoudness();
  // An address that names a watchpoint opens it once the lists are here, and never again after it is closed.
  const { focus } = settingsSearch(useSearch({ strict: false }));
  const [arrived, setArrived] = useState<string | null>(null);
  const scope = { project: project.name };
  const header = {
    sectionKey: SettingsSectionKey.Watchpoints,
    project,
  } as const;
  if (yours.data === undefined || here.data === undefined)
    return (
      <Stack gap="sm" component="section" aria-label="Watchpoints">
        <SettingsPageHeader
          {...header}
          guide={guide.opener}
          actions={
            <SplitButtonLoading label="Add Watchpoint" menuLabel="More ways to add a watchpoint" />
          }
        />
        {yours.isError || here.isError ? (
          <Alert color="red" title="Couldn't read the watchpoints">
            {(yours.error ?? here.error)?.message}
          </Alert>
        ) : (
          <PageLoading
            shape={PageLoadingShape.Table}
            label="Reading the watchpoints"
            columns={WATCHPOINT_LOADING_COLUMNS}
            rows={4}
            cellLines={4}
            verticalSpacing="xs"
            horizontalSpacing="xs"
          />
        )}
      </Stack>
    );
  const entries = here.data.entries;
  const rows = projectRows(yours.data, entries);
  const taken = keysInUse(yours.data, entries);
  if (focus !== undefined && arrived !== focus) {
    setArrived(focus);
    const named = rows.find((row) => watchpointFocus(row.key) === focus);
    if (named !== undefined) edit.request(named);
  }
  const save = async (next: ProjectWatchpointEntry[], done: () => void) => {
    edit.setProblem(null);
    try {
      await set.mutateAsync(next);
      done();
    } catch (error) {
      edit.setProblem(refusal(error));
    }
  };
  const tableRows = rows.map((row): WatchpointTableRow => ({
    key: row.key,
    label: row.shown.label,
    why: row.shown.why,
    globs: row.shown.globs,
    coverage: countFor(row.key),
    level: isOffHere(row) ? FaderLevel.Off : row.shown.loudness,
    risky:
      row.shown.cardOnlyOnRisky &&
      hasChangeClassifier(row.shown) &&
      row.shown.loudness !== WatchpointLoudness.Show,
    cost: costs?.find((c) => c.key === row.key),
    marks:
      row.yours === null ? (
        <Pill>This Project</Pill>
      ) : isOverride(row) ? (
        <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
          set here
        </Text>
      ) : null,
    offGets: OFF_RUNG.gets(project.name),
    ...(row.yours === null
      ? { offUnavailable: 'Remove a watchpoint of this project to stop watching it.' }
      : {}),
  }));
  const levelChosen = (key: string, level: FaderLevel) => {
    const row = rows.find((r) => r.key === key);
    if (row === undefined) return;
    if (row.yours === null) {
      if (level !== FaderLevel.Off)
        void save(withItem(entries, { ...row.shown, loudness: level }), () => undefined);
      return;
    }
    void save(withChoice(entries, row, pickedChoice(row, level)), () => undefined);
  };
  const opened = edit.editing;
  const saveFromDrawer = (next: Watchpoint) => {
    void save(withItem(entries, next), edit.close);
  };
  const add = () => {
    edit.request(null);
  };
  const addButton = (
    <SplitButton label="Add Watchpoint" menuLabel="More ways to add a watchpoint" onClick={add}>
      <LibraryItems
        taken={taken}
        disabled={set.isPending}
        coverage={countFor}
        where="This Project"
        onAdd={(starter) => {
          void save(withItem(entries, starter), () => {
            added.mark(starter);
          });
        }}
      />
    </SplitButton>
  );
  return (
    <Stack gap="sm" component="section" aria-label="Watchpoints">
      {/* While nothing applies, the empty state holds the add and the guide; the header holds them after. */}
      <SettingsPageHeader
        {...header}
        {...(rows.length === 0 ? {} : { guide: guide.opener, actions: addButton })}
      />
      {rows.length === 0 ? (
        <EmptyState
          icon={IconEye}
          title="Nothing watched yet"
          extra={
            <>
              {addButton}
              <Button variant="default" onClick={guide.opener.onOpen}>
                {WATCHPOINTS_GUIDE}
              </Button>
            </>
          }
        >
          Name the files you want to judge yourself, and 10db shows you every change to them.
        </EmptyState>
      ) : (
        <>
          {added.note}
          <WatchpointTable
            rows={tableRows}
            help={<WhenItMatchesHelp guide={guide} scope={scope} />}
            sorted={sorted}
            onSorted={setSorted}
            addedKey={added.key}
            pending={set.isPending}
            offWhere={project.name}
            cardsTitle="Cards, 14 Days"
            onOpen={(key) => {
              const row = rows.find((r) => r.key === key);
              if (row !== undefined) edit.request(row);
            }}
            onLevel={levelChosen}
          />
        </>
      )}
      {edit.problem !== null && !edit.opened && removing === null ? (
        <Alert color="red" title="Couldn't save the watchpoint">
          {edit.problem}
        </Alert>
      ) : null}
      {edit.opened ? (
        <WatchpointDrawer
          key={opened?.key ?? 'new'}
          watchpoint={opened?.shown ?? null}
          coverage={opened === null ? undefined : countFor(opened.key)}
          takenKeys={taken}
          saving={set.isPending}
          problem={removing === null ? edit.problem : null}
          onDirty={edit.setDirty}
          onSave={saveFromDrawer}
          {...(opened !== null && isOffHere(opened)
            ? {
                // Dropping the `off` entry follows All Projects again, which is on.
                onUnchangedSave: () => {
                  void save(withoutKey(entries, opened.key), edit.close);
                },
              }
            : {})}
          offUnavailable={
            opened?.yours === null ? OFF_OWN_ROW : 'Turn it off from its row in the table.'
          }
          onClose={edit.close}
          {...(opened !== null && opened.yours === null
            ? {
                onRemove: () => {
                  edit.setProblem(null);
                  setRemoving(opened);
                },
              }
            : {})}
          {...(opened?.yours ? { note: noteFor(opened) } : {})}
          {...(opened !== null && isOverride(opened)
            ? {
                onUseDefault: () => {
                  void save(withoutKey(entries, opened.key), edit.close);
                },
              }
            : {})}
        />
      ) : null}
      {edit.discardModal}
      <ConfirmModal
        opened={removing !== null}
        title="Remove Watchpoint"
        confirmLabel="Remove Watchpoint"
        destructive
        loading={set.isPending}
        error={edit.problem}
        onCancel={() => {
          setRemoving(null);
        }}
        onConfirm={() => {
          if (removing === null) return;
          void save(withoutKey(entries, removing.key), () => {
            setRemoving(null);
            edit.close();
          });
        }}
      >
        {`Remove ${removing?.shown.label ?? 'this watchpoint'} from this project?`}
      </ConfirmModal>
      <WatchpointsGuide
        guide={guide}
        scope={scope}
        {...(rows.length === 0 ? { onAdd: add } : {})}
      />
    </Stack>
  );
}
