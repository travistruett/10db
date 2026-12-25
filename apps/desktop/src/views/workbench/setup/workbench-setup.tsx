import {
  AreaRole,
  setupAreasProblem,
  type ProjectDto,
  type SettingField,
  type WorkbenchSetupDto,
} from '@10db/contracts';
import { EmptyState } from '../../../shell/empty-state';
import { TitleRow } from '../../../shell/title-row';
import {
  Anchor,
  Button,
  Checkbox,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { IconMap2, IconTools } from '@tabler/icons-react';
import { useState } from 'react';
import { passKeys, useWorkbenchSetup } from '../../../daemon/pass-queries';
import { queryKeys, usePatchProject } from '../../../daemon/queries';
import { SettingsSectionKey } from '../../settings/sections';
import { AreasSection, RenameList } from './areas-section';
import {
  settingDrafts,
  settingsPatch,
  suggestionsBesideFile,
  type SettingDraft,
} from './setting-drafts';
import { SettingRows, type SettingChange } from './setting-rows';
import { applyLabel, changeSentence, renamesOf } from './setup-groups';
import {
  areasAfter,
  areasChanged,
  newPagesOf,
  relabelOf,
  settledSetup,
  setupPatch,
} from './setup-rules';
import { CONTENT_WIDTH_PX, ContentWidth } from '../../../shell/content-width';
import { LineGrid } from '../../../shell/line-grid';
import { PrerequisiteLines } from '../prerequisite-lines';

function SettingsLink() {
  return (
    <Anchor
      size="sm"
      renderRoot={(props) => (
        <Link {...props} to="/settings/$section" params={{ section: SettingsSectionKey.Areas }} />
      )}
    >
      Settings › Areas and Hazards
    </Anchor>
  );
}

export interface WorkbenchSetupProps {
  readonly project: ProjectDto;
  /** Closes the modal unsaved; given only in the modal, which holds the title. */
  readonly onCancel?: () => void;
  /** Called once Apply has saved the project. */
  readonly onApplied?: () => void;
}

/**
 * The Workbench setup: 10db read the repository and proposes the project's areas rebuilt
 * with a page per route, and the settings a pass wants; the builder unticks what they don't want and
 * saves it all with one Apply, a single `PATCH /projects/:id`.
 */
export function WorkbenchSetup({ project, onCancel, onApplied }: WorkbenchSetupProps) {
  const read = useWorkbenchSetup(project.id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const apply = usePatchProject(project.id);
  // The builder's ticks on the new pages, over the default that a page left out before starts unticked.
  const [tickEdits, setTickEdits] = useState<Readonly<Record<string, boolean>>>({});
  // The builder's ticks and edits by field, over the suggestions as the daemon gave them.
  const [settingEdits, setSettingEdits] = useState<Partial<Record<SettingField, SettingChange>>>(
    {},
  );
  // A first setup rebuilds the areas by default, and so does one that found a page not yet left out;
  // otherwise, once the project has pages, rebuilding is opt-in.
  const hasPages = project.areas.some((area) => area.role === AreaRole.Page);
  const [rebuildEdit, setRebuildEdit] = useState<boolean | null>(null);
  // A rename offered by itself starts ticked: it is what the builder is asked.
  const [renameOn, setRenameOn] = useState(true);
  const back =
    onCancel === undefined ? null : (
      <Button variant="default" onClick={onCancel}>
        Cancel
      </Button>
    );
  const heading =
    onCancel === undefined ? (
      <>
        <TitleRow title={`Set up ${project.name} for the UI Workbench`} />
        <Text>
          Work through pages with the agents, live. 10db read the code and found these pages. Untick
          any you don&apos;t want.
        </Text>
      </>
    ) : (
      <Text size="sm">
        10db read the code and found these pages. Untick any you don&apos;t want.
      </Text>
    );

  const readingScreen = (
    <Stack gap="md" w="100%" maw={CONTENT_WIDTH_PX[ContentWidth.Reading]} mx="auto">
      {heading}
      <Group gap="sm">
        <Loader size="sm" />
        <Text size="sm" c="dimmed" role="status">
          Reading the repository…
        </Text>
      </Group>
    </Stack>
  );

  if (read.isPending) return readingScreen;
  if (read.isError)
    return (
      <Stack gap="md" w="100%" maw={CONTENT_WIDTH_PX[ContentWidth.Reading]} mx="auto">
        {heading}
        <Text size="sm" c="red" role="alert">
          {`The setup could not be read: ${read.error.message}`}
        </Text>
        <Group gap="md">
          <Button
            variant="default"
            onClick={() => {
              void read.refetch();
            }}
          >
            Try Again
          </Button>
          <SettingsLink />
          {back}
        </Group>
      </Stack>
    );

  // The last proposal stays on screen while the repository is read again, so the builder's ticks and edits
  // stay with it, but a save may have made it old: Apply waits for the read, a paused one included.
  const { current } = read.data;
  const reading = read.fetchStatus !== 'idle';
  const ticked = (name: string) => tickEdits[name] ?? !current.leftOutPages.includes(name);
  const unticked = [
    ...read.data.areas.pages.map((page) => page.name),
    ...read.data.areas.splits.map((row) => row.from),
  ].filter((name) => !ticked(name));
  // When a rename is all the rebuild offers it is its own choice, and saves nothing but the names;
  // ticking a page left out before asks for the whole rebuild.
  const relabel = relabelOf(read.data, current.areas, current.leftOutPages);
  const renaming = read.data.areas.pages.every((page) => unticked.includes(page.name))
    ? relabel
    : null;
  const setup =
    renaming === null
      ? read.data
      : { ...read.data, areas: { ...read.data.areas, proposed: renaming } };
  const rebuild =
    renaming === null
      ? (rebuildEdit ?? (!hasPages || newPagesOf(setup, current.leftOutPages).length > 0))
      : renameOn;
  const suggestions = suggestionsBesideFile(setup.settings, project.repoFile?.actions);
  const drafts: SettingDraft[] = settingDrafts(suggestions).map((d) => ({
    ...d,
    ...settingEdits[d.field],
  }));
  // A rebuild that changes nothing is not offered: no rebuild line, Apply for splits and settings alone.
  const rebuildOffered = areasChanged(setup.areas.proposed, current.areas);
  const splits = setup.areas.splits;
  const splitsTicked = splits.filter((row) => !unticked.includes(row.from)).length;
  const offered = rebuildOffered || splits.length > 0;
  const areasOn = rebuildOffered && rebuild;
  const result = areasAfter(setup, current.areas, unticked, areasOn);
  const changed = areasChanged(result, current.areas);
  const onTick = (name: string, on: boolean) => {
    setTickEdits((edits) => ({ ...edits, [name]: on }));
    // Only a rebuild makes a page, so ticking one asks for it.
    if (on && setup.areas.pages.some((page) => page.name === name)) setRebuildEdit(true);
  };
  const onTickMany = (names: readonly string[], on: boolean) => {
    setTickEdits((edits) => ({ ...edits, ...Object.fromEntries(names.map((n) => [n, on])) }));
    if (on && names.some((n) => setup.areas.pages.some((page) => page.name === n)))
      setRebuildEdit(true);
  };
  const addedPages = areasOn
    ? setup.areas.pages.map((page) => page.name).filter((name) => !unticked.includes(name))
    : [];
  const renames = renamesOf(current.areas, renaming ?? (areasOn ? result : []));
  const sentence = areasOn ? changeSentence(current.areas, result, addedPages) : '';
  const renameCount = `${String(renames.length)} ${renames.length === 1 ? 'page' : 'pages'}`;
  const nothing = !offered && suggestions.length === 0;
  // An earlier read that found nothing says nothing about the one under way.
  if (nothing && reading) return readingScreen;
  if (nothing)
    return (
      <Stack gap="md">
        {onCancel === undefined ? <TitleRow title="UI Workbench" /> : null}
        <EmptyState
          icon={IconTools}
          title={hasPages ? 'No new pages' : 'No pages found'}
          action={{
            label: 'Open Areas and Hazards',
            icon: IconMap2,
            onClick: () => {
              void navigate({
                to: '/settings/$section',
                params: { section: SettingsSectionKey.Areas },
              });
            },
          }}
        >
          {hasPages
            ? `10db read ${project.name} and found nothing to change.`
            : `10db read ${project.name} and found no routes to work through. A page is an area with a route.`}
        </EmptyState>
        {back === null ? null : <Group justify="flex-end">{back}</Group>}
      </Stack>
    );

  const problem = changed
    ? setupAreasProblem(
        result,
        project.hazards.map((h) => h.name),
      )
    : null;
  const body = setupPatch(
    setup,
    current.areas,
    unticked,
    settingsPatch(drafts),
    areasOn,
    current.leftOutPages,
  );
  return (
    <Stack gap="lg" w="100%" maw={CONTENT_WIDTH_PX[ContentWidth.Reading]} mx="auto">
      {renaming === null ? (
        heading
      ) : (
        <Text size="sm">No new pages. Some you have can read by clearer names.</Text>
      )}
      {!offered ? (
        <Text size="sm">No new pages found.</Text>
      ) : (
        <Stack gap="sm">
          {renaming !== null ? (
            <Stack gap={6}>
              <Checkbox
                checked={renameOn}
                onChange={(event) => {
                  setRenameOn(event.currentTarget.checked);
                }}
                label={`Rename ${renameCount}`}
                description={
                  splitsTicked === 0
                    ? 'Only their names change: your areas and tasks stay as they are.'
                    : `Their names change, and ${splitsTicked === 1 ? 'the split ticked below is' : `the ${String(splitsTicked)} splits ticked below are`} saved too, moving open tasks to the new areas.`
                }
              />
              <ScrollArea.Autosize mah={200} pl={32}>
                <RenameList renames={renames} />
              </ScrollArea.Autosize>
            </Stack>
          ) : rebuildOffered ? (
            <Stack gap={6}>
              {areasOn && sentence !== '' ? <Text size="sm">{sentence}</Text> : null}
              {hasPages ? (
                <Checkbox
                  checked={rebuild}
                  onChange={(event) => {
                    setRebuildEdit(event.currentTarget.checked);
                  }}
                  label="Split folders into their pages"
                  description="Rebuilds the areas from the code: adds new pages, splits folders of several screens, marks shared code and renames pages. Off, none of that is saved."
                />
              ) : null}
            </Stack>
          ) : null}
          <AreasSection
            areas={setup.areas}
            result={result}
            unticked={unticked}
            onTick={onTick}
            onTickMany={onTickMany}
            renames={renames}
            rebuilding={renaming === null && areasOn}
          />
        </Stack>
      )}
      {drafts.length === 0 ? null : (
        <Stack gap="sm" component="section" aria-label="Settings">
          <Title order={5}>Settings</Title>
          <SettingRows
            drafts={drafts}
            onChange={(field, change) => {
              setSettingEdits((edits) => ({ ...edits, [field]: { ...edits[field], ...change } }));
            }}
          />
        </Stack>
      )}
      <Stack gap="xs" component="section" aria-label="Preview and sharing">
        <Title order={5}>Preview and sharing</Title>
        <LineGrid>
          <PrerequisiteLines project={project} />
        </LineGrid>
      </Stack>
      <Stack
        gap="xs"
        pos="sticky"
        bottom={onCancel === undefined ? 0 : 'calc(-1 * var(--mantine-spacing-md))'}
        bg="var(--mantine-color-body)"
        pt="sm"
        pb={onCancel === undefined ? 'sm' : 'md'}
        style={{ borderTop: '1px solid var(--mantine-color-default-border)', zIndex: 2 }}
      >
        {problem === null && apply.error === null ? null : (
          <Text size="sm" c="red" role="alert">
            {problem ?? apply.error?.message}
          </Text>
        )}
        <Group justify="flex-end" gap="sm">
          {back}
          <Button
            disabled={reading || body === null || problem !== null}
            loading={apply.isPending}
            onClick={() => {
              if (body === null) return;
              apply.mutate(body, {
                onSuccess: (saved) => {
                  // The start page's new-pages line goes at once; the repository is read again behind it.
                  queryClient.setQueryData<WorkbenchSetupDto>(
                    queryKeys.workbenchSetup(project.id),
                    (old) => (old === undefined ? old : settledSetup(old, saved)),
                  );
                  void queryClient.invalidateQueries({
                    queryKey: queryKeys.workbenchSetup(project.id),
                  });
                  // The start page's Pages list is the project's pages: the ones just added join it.
                  void queryClient.invalidateQueries({ queryKey: passKeys.start(project.id) });
                  onApplied?.();
                },
                onError: () => {
                  // Keep the builder's ticks and edits, but replace the proposal they were based on.
                  void queryClient.invalidateQueries({
                    queryKey: queryKeys.workbenchSetup(project.id),
                  });
                },
              });
            }}
          >
            {reading
              ? 'Reading…'
              : applyLabel(
                  addedPages.length,
                  // With a split ticked Apply does more than rename, so it reads Apply.
                  renaming !== null && areasOn && splitsTicked === 0 ? renames.length : 0,
                )}
          </Button>
        </Group>
      </Stack>
    </Stack>
  );
}
