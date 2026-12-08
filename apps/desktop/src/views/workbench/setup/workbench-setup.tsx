import {
  AreaRole,
  setupAreasProblem,
  type ProjectDto,
  type SettingField,
  type WorkbenchSetupDto,
} from '@10db/contracts';
import { EmptyState } from '../../../shell/empty-state';
import { TitleRow } from '../../../shell/title-row';
import { Anchor, Button, Checkbox, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { IconMap2, IconTools } from '@tabler/icons-react';
import { useState } from 'react';
import { passKeys, setupKeys, useWorkbenchSetup } from '../../../daemon/pass-queries';
import { usePatchProject } from '../../../daemon/queries';
import { SettingsSectionKey } from '../../settings/sections';
import { AreasSection } from './areas-section';
import {
  settingDrafts,
  settingsPatch,
  suggestionsBesideFile,
  type SettingDraft,
} from './setting-drafts';
import { SettingRows, type SettingChange } from './setting-rows';
import { areasAfter, areasChanged, newPagesOf, settledSetup, setupPatch } from './setup-rules';
import { CONTENT_WIDTH_PX, ContentWidth } from '../../../shell/content-width';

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
          Work through pages with the agents, live. 10db read the repository and suggests what
          follows; untick anything you don&apos;t want.
        </Text>
      </>
    ) : (
      <Text size="sm">
        10db read the repository and suggests what follows; untick anything you don&apos;t want.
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

  const setup = read.data;
  // The last proposal stays on screen while the repository is read again, so the builder's ticks and edits
  // stay with it, but a save may have made it old: Apply waits for the read, a paused one included.
  const reading = read.fetchStatus !== 'idle';
  const ticked = (name: string) => tickEdits[name] ?? !project.leftOutPages.includes(name);
  const unticked = [
    ...setup.areas.pages.map((page) => page.name),
    ...setup.areas.splits.map((row) => row.from),
  ].filter((name) => !ticked(name));
  const rebuild = rebuildEdit ?? (!hasPages || newPagesOf(setup, project.leftOutPages).length > 0);
  const suggestions = suggestionsBesideFile(setup.settings, project.repoFile?.actions);
  const drafts: SettingDraft[] = settingDrafts(suggestions).map((d) => ({
    ...d,
    ...settingEdits[d.field],
  }));
  // A rebuild that changes nothing is not offered: no rebuild line, Apply for splits and settings alone.
  const rebuildOffered = areasChanged(setup.areas.proposed, project.areas);
  const splits = setup.areas.splits;
  const offered = rebuildOffered || splits.length > 0;
  const areasOn = rebuildOffered && rebuild;
  const result = areasAfter(setup, project.areas, unticked, areasOn);
  const changed = areasChanged(result, project.areas);
  const onTick = (name: string, on: boolean) => {
    setTickEdits((edits) => ({ ...edits, [name]: on }));
    // Only a rebuild makes a page, so ticking one asks for it.
    if (on && !areasOn && setup.areas.pages.some((page) => page.name === name))
      setRebuildEdit(true);
  };
<<<<<<< 582df1eb6e5aba58e9555e04c60374d2c32df2a3
  if (!offered && suggestions.length === 0)
||||||| ae8d12dc6
  if (!offered && setup.settings.length === 0)
=======
  const nothing = !offered && setup.settings.length === 0;
  // An earlier read that found nothing says nothing about the one under way.
  if (nothing && reading) return readingScreen;
  if (nothing)
>>>>>>> c6cc541bc23b29645ba3cae23d97dedc8abe476d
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
    project.areas,
    unticked,
    settingsPatch(drafts),
    areasOn,
    project.leftOutPages,
  );
  return (
    <Stack gap="lg" w="100%" maw={CONTENT_WIDTH_PX[ContentWidth.Reading]} mx="auto">
      {heading}
      {!offered ? (
        <Text size="sm">No new pages found.</Text>
      ) : (
        <Stack gap="sm">
          {hasPages && rebuildOffered ? (
            <Checkbox
              checked={rebuild}
              onChange={(event) => {
                setRebuildEdit(event.currentTarget.checked);
              }}
              label={`Rebuild areas: ${String(setup.areas.pages.length)} new ${
                setup.areas.pages.length === 1 ? 'page' : 'pages'
              }, ${String(project.areas.length)} → ${String(result.length)} ${result.length === 1 ? 'area' : 'areas'}`}
            />
          ) : null}
          <AreasSection
            project={project}
            areas={setup.areas}
            result={result}
            unticked={unticked}
            onTick={onTick}
            summarized={hasPages}
            rebuilding={areasOn}
          />
        </Stack>
      )}
      {drafts.length === 0 ? null : (
        <Stack gap="sm" component="section" aria-label="Settings">
          <Title order={3}>Settings</Title>
          <SettingRows
            drafts={drafts}
            onChange={(field, change) => {
              setSettingEdits((edits) => ({ ...edits, [field]: { ...edits[field], ...change } }));
            }}
          />
        </Stack>
      )}
      <Stack gap="xs">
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
                  queryClient.setQueryData<WorkbenchSetupDto>(setupKeys.of(project.id), (old) =>
                    old === undefined ? old : settledSetup(old, saved),
                  );
                  void queryClient.invalidateQueries({ queryKey: setupKeys.of(project.id) });
                  // The start page's Pages list is the project's pages: the ones just added join it.
                  void queryClient.invalidateQueries({ queryKey: passKeys.start(project.id) });
                  onApplied?.();
                },
              });
            }}
          >
            {reading ? 'Reading…' : 'Apply'}
          </Button>
        </Group>
      </Stack>
    </Stack>
  );
}
