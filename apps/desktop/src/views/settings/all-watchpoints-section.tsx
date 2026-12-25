import {
  hasChangeClassifier,
  STARTER_WATCHPOINTS,
  WatchpointLoudness,
  WatchpointCoverageState,
  type Watchpoint,
  type WatchpointCoverage,
} from '@10db/contracts';
import { Alert, Button, Group, Menu, Stack, Text, Tooltip } from '@mantine/core';
import { IconEye } from '@tabler/icons-react';
import { useState } from 'react';
import {
  useSetYourWatchpoints,
  useWatchpointCoverage,
  useWatchpointCost,
  useYourWatchpoints,
} from '../../daemon/watchpoint-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { EmptyState } from '../../shell/empty-state';
import { usePageGuide } from '../../shell/page-guide';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { SettingsSectionKey } from './sections';
import { SettingsPageHeader } from './settings-page';
import { SplitButton, SplitButtonLoading } from './split-button';
import { WatchpointDrawer } from './watchpoint-drawer';
import { refusal, useJustAdded, useWatchpointEditing } from './watchpoint-editing';
import { coverageLookup, withItem, withoutKey } from './watchpoint-lists';
import { FaderLevel } from './watchpoint-fader';
import {
  useSortByLoudness,
  WATCHPOINT_LOADING_COLUMNS,
  WatchpointTable,
  type WatchpointTableRow,
} from './watchpoint-table';
import { WATCHPOINTS_GUIDE, WatchpointsGuide, WhenItMatchesHelp } from './watchpoints-guide';

/** Off is a project's choice: your list says what to watch, and a project turns one off for itself. */
const OFF_ALL_PROJECTS = 'Off is set in each project, under This Project › Watchpoints.';

/**
 * What a starter covers, as its item says it beside the name: "14 files", "629+ files", "every file" or
 * "Counting…". The group heading says whether it fits or asks the judge.
 */
function countWords(coverage: WatchpointCoverage): string {
  if (coverage.state === WatchpointCoverageState.Counting) return 'Counting…';
  if (
    coverage.state === WatchpointCoverageState.Unreadable ||
    (coverage.partial && coverage.files === 0)
  )
    return 'Not counted';
  if (coverage.asks && coverage.files > 0 && coverage.files === coverage.repoFiles)
    return 'every file';
  return `${String(coverage.files)}${coverage.partial ? '+' : ''} file${coverage.files === 1 ? '' : 's'}`;
}

/** The menu's group names: for All Projects the counts are taken across the projects, otherwise in one. */
const GROUPS = {
  'All Projects': { fits: 'Fits Your Projects', none: 'Nothing in Your Projects Yet' },
  'This Project': { fits: 'Fits This Project', none: 'Nothing Here Yet' },
} as const;

/**
 * The library's starters not in `taken`, as menu items, or one disabled line when every one is. Each is one line:
 * its name and, with `coverage`, how much it covers here; what it is for (its `why`) is the item's tooltip. The
 * starters that cover files come first, most files first, and the rest sit under "Nothing here yet".
 */
export function LibraryItems({
  taken,
  onAdd,
  disabled,
  where,
  coverage,
}: {
  readonly taken: ReadonlySet<string>;
  readonly onAdd: (starter: Watchpoint) => void;
  /** While a save is on its way, so an add is never built from the list before it. */
  readonly disabled: boolean;
  /** Which scope's page the menu is on, so its groups say where the count was taken. */
  readonly where: keyof typeof GROUPS;
  /** Each starter's count where this menu is; the menu is one flat list until it is read. */
  readonly coverage?: (key: string) => WatchpointCoverage | undefined;
}) {
  const missing = STARTER_WATCHPOINTS.filter((s) => !taken.has(s.key));
  const item = (starter: Watchpoint, found: WatchpointCoverage | undefined) => (
    <Tooltip
      key={starter.key}
      label={starter.why}
      position="right"
      offset={12}
      multiline
      w={260}
      openDelay={300}
      withinPortal
    >
      <Menu.Item
        disabled={disabled}
        onClick={() => {
          onAdd(starter);
        }}
      >
        <Group gap="lg" justify="space-between" wrap="nowrap" w={240}>
          <Text size="sm" truncate>
            {starter.label}
          </Text>
          {found === undefined ||
          (found.state === WatchpointCoverageState.Counted &&
            found.files === 0 &&
            !found.partial) ? null : (
            <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
              {countWords(found)}
            </Text>
          )}
        </Group>
      </Menu.Item>
    </Tooltip>
  );
  if (missing.length === 0)
    return (
      <>
        <Menu.Label>Starters</Menu.Label>
        <Menu.Item disabled>Every starter is in your list</Menu.Item>
      </>
    );
  const counts = missing.map((starter) => ({ starter, found: coverage?.(starter.key) }));
  if (coverage === undefined || counts.some((c) => c.found === undefined))
    return (
      <>
        <Menu.Label>Starters</Menu.Label>
        {counts.map(({ starter }) => item(starter, undefined))}
      </>
    );
  const counting = (c: { found: WatchpointCoverage | undefined }) =>
    c.found?.state === WatchpointCoverageState.Counting;
  const hasFiles = (c: { found: WatchpointCoverage | undefined }) =>
    c.found?.state === WatchpointCoverageState.Counted && c.found.files > 0;
  // A count that could not be made in full is not "nothing here": it sits in Fits, after the counted ones.
  const notInFull = (c: { found: WatchpointCoverage | undefined }) =>
    c.found?.state === WatchpointCoverageState.Unreadable ||
    (c.found?.partial === true && c.found.files === 0);
  // Starters that only ask the judge a question are never ranked by count: their paths say what they ask about.
  const fits = [
    ...counts
      .filter((c) => (counting(c) || hasFiles(c)) && c.found?.asks !== true)
      .toSorted((a, b) => (b.found?.files ?? 0) - (a.found?.files ?? 0)),
    ...counts.filter((c) => notInFull(c) && c.found?.asks !== true),
  ];
  const asks = counts.filter((c) => (counting(c) || hasFiles(c)) && c.found?.asks === true);
  const none = counts.filter((c) => !fits.includes(c) && !asks.includes(c));
  return (
    <>
      {fits.length === 0 ? null : (
        <>
          <Menu.Label>{GROUPS[where].fits}</Menu.Label>
          {fits.map(({ starter, found }) => item(starter, found))}
        </>
      )}
      {asks.length === 0 ? null : (
        <>
          <Menu.Label>Ask the Judge</Menu.Label>
          {asks.map(({ starter, found }) => item(starter, found))}
        </>
      )}
      {none.length === 0 ? null : (
        <>
          <Menu.Label>{GROUPS[where].none}</Menu.Label>
          {none.map(({ starter, found }) => item(starter, found))}
        </>
      )}
    </>
  );
}

/** Your watchpoints, which apply in every project unless a project sets its own. */
export function AllWatchpointsSection() {
  const yours = useYourWatchpoints();
  const set = useSetYourWatchpoints();
  const countFor = coverageLookup(useWatchpointCoverage(null));
  const costs = useWatchpointCost(null).data;
  const added = useJustAdded();
  const edit = useWatchpointEditing<Watchpoint>((w) => w.label);
  const [removing, setRemoving] = useState<Watchpoint | null>(null);
  const guide = usePageGuide(WATCHPOINTS_GUIDE);
  const [sorted, setSorted] = useSortByLoudness();
  if (yours.data === undefined)
    return (
      <Stack gap="sm" component="section" aria-label="Watchpoints">
        <SettingsPageHeader
          sectionKey={SettingsSectionKey.AllWatchpoints}
          guide={guide.opener}
          actions={
            <SplitButtonLoading label="Add Watchpoint" menuLabel="More ways to add a watchpoint" />
          }
        />
        {yours.isError ? (
          <Alert color="red" title="Couldn't read the watchpoints">
            {yours.error.message}
          </Alert>
        ) : (
          <>
            <PageLoading
              shape={PageLoadingShape.Table}
              label="Reading the watchpoints"
              columns={WATCHPOINT_LOADING_COLUMNS}
              rows={4}
              cellLines={3}
              verticalSpacing="xs"
              horizontalSpacing="md"
            />
          </>
        )}
      </Stack>
    );
  const list = yours.data;
  const save = async (next: Watchpoint[], done: () => void) => {
    edit.setProblem(null);
    try {
      await set.mutateAsync(next);
      done();
    } catch (error) {
      edit.setProblem(refusal(error));
    }
  };
  const rows = list.map((w): WatchpointTableRow => ({
    key: w.key,
    label: w.label,
    why: w.why,
    globs: w.globs,
    coverage: countFor(w.key),
    level: w.loudness,
    risky: w.cardOnlyOnRisky && hasChangeClassifier(w) && w.loudness !== WatchpointLoudness.Show,
    cost: costs?.find((c) => c.key === w.key),
    offGets: OFF_ALL_PROJECTS,
    offUnavailable: OFF_ALL_PROJECTS,
  }));
  const add = () => {
    edit.request(null);
  };
  const addButton = (
    <SplitButton label="Add Watchpoint" menuLabel="More ways to add a watchpoint" onClick={add}>
      <LibraryItems
        taken={new Set(list.map((w) => w.key))}
        disabled={set.isPending}
        coverage={countFor}
        where="All Projects"
        onAdd={(starter) => {
          void save([...list, starter], () => {
            added.mark(starter);
          });
        }}
      />
    </SplitButton>
  );
  return (
    <Stack gap="sm" component="section" aria-label="Watchpoints">
      {/* While the list is empty, the empty state holds the add and the guide; the header holds them after. */}
      <SettingsPageHeader
        sectionKey={SettingsSectionKey.AllWatchpoints}
        {...(list.length === 0 ? {} : { guide: guide.opener, actions: addButton })}
      />
      {list.length === 0 ? (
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
            rows={rows}
            help={<WhenItMatchesHelp guide={guide} scope={null} />}
            sorted={sorted}
            onSorted={setSorted}
            addedKey={added.key}
            pending={set.isPending}
            offWhere={null}
            cardsTitle="Cards, 14 Days"
            onOpen={(key) => {
              const row = list.find((w) => w.key === key);
              if (row !== undefined) edit.request(row);
            }}
            onLevel={(key, level) => {
              const row = list.find((w) => w.key === key);
              if (row !== undefined && level !== FaderLevel.Off)
                void save(withItem(list, { ...row, loudness: level }), () => undefined);
            }}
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
          key={edit.editing?.key ?? 'new'}
          watchpoint={edit.editing}
          coverage={edit.editing === null ? undefined : countFor(edit.editing.key)}
          takenKeys={new Set(list.map((w) => w.key))}
          saving={set.isPending}
          problem={removing === null ? edit.problem : null}
          onDirty={edit.setDirty}
          onSave={(next) => {
            void save(withItem(list, next), edit.close);
          }}
          offUnavailable={OFF_ALL_PROJECTS}
          onClose={edit.close}
          {...(edit.editing === null
            ? {}
            : {
                onRemove: () => {
                  edit.setProblem(null);
                  setRemoving(edit.editing);
                },
              })}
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
          void save(withoutKey(list, removing.key), () => {
            setRemoving(null);
            edit.close();
          });
        }}
      >
        {`Remove ${removing?.label ?? 'this watchpoint'} from every project? Tasks stop showing you its changes.`}
      </ConfirmModal>
      <WatchpointsGuide guide={guide} scope={null} {...(list.length === 0 ? { onAdd: add } : {})} />
    </Stack>
  );
}
