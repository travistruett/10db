import {
  AreaRole,
  pageLabel,
  TaskPreviewState,
  type AppAnswer,
  type AppBudgetAsk,
  type ProjectViewDto,
} from '@10db/contracts';
import { Button, Group, Select, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useDaemon } from '../../daemon/provider';
import { useOpenProjectApp, useProjectApp } from '../../daemon/project-app-queries';
import { dropPreviewPicks, openPreview, previewAvailable } from '../../desktop/preview';
import { AppBudgetAskView } from '../../shell/app-budget-ask';
import { scratchApps, useHeldNotes } from './scratch-app';
import { placeScratchNote } from './scratch-note';

/**
 * Open the App, on the start page: the project's app at its base branch, run in a scratch copy and shown in the
 * Preview, with what starting it costs under the button. Its first note opens a pass on the page it marks.
 */
export function OpenTheApp({ project }: { readonly project: ProjectViewDto }) {
  const app = useProjectApp(project.id);
  const open = useOpenProjectApp();
  const [ask, setAsk] = useState<AppBudgetAsk | null>(null);
  const state = app.data?.state;
  if (!previewAvailable() || state === undefined || state === TaskPreviewState.None) return null;
  const waiting = state === TaskPreviewState.Waiting;
  const run = (answer?: AppAnswer): void => {
    setAsk(null);
    void (async () => {
      const opened = await open.mutateAsync({
        projectId: project.id,
        ...(answer === undefined ? {} : { answer }),
      });
      if (!opened.ok) {
        if (opened.ask !== null) {
          setAsk(opened.ask);
          return;
        }
        throw new Error(opened.problem);
      }
      const appUrl = new URL(opened.url).origin;
      scratchApps.set(project.id, { appUrl, copyId: opened.copyId, repoPath: project.repoPath });
      await openPreview({
        projectId: project.id,
        appUrl,
        route: '/',
        taskId: null,
        pageLabel: project.name,
        repoPath: project.repoPath,
        copyId: opened.copyId,
      });
      if (opened.signedOutBecause !== null)
        notifications.show({
          color: 'yellow',
          title: 'Opened signed out',
          message: opened.signedOutBecause,
        });
    })().catch((failure: unknown) => {
      notifications.show({
        color: 'red',
        title: "Couldn't open the app",
        message: failure instanceof Error ? failure.message : String(failure),
      });
    });
  };
  return (
    <Stack gap={2} align="flex-start">
      <Button
        variant="default"
        size="xs"
        disabled={open.isPending || waiting}
        onClick={() => {
          run();
        }}
      >
        {waiting ? 'Waiting for memory…' : open.isPending ? 'Opening the App…' : 'Open the App'}
      </Button>
      {ask === null && state === TaskPreviewState.Stopped && app.data?.expect != null ? (
        <Text size="xs" c="dimmed" data-testid="open-app-cost">
          {app.data.expect.sentence} · at {app.data.baseBranch}
        </Text>
      ) : null}
      {ask === null ? null : (
        <AppBudgetAskView
          ask={ask}
          busy={open.isPending}
          onAnswer={run}
          onCancel={() => {
            setAsk(null);
          }}
        />
      )}
    </Stack>
  );
}

/** A note made in Open the App whose route matches no page: it asks which page the note is for. */
export function HeldNoteAsk({ project }: { readonly project: ProjectViewDto }) {
  const held = useHeldNotes().find((note) => note.projectId === project.id);
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  if (held === undefined) return null;
  const pages = project.areas.filter((area) => area.role === AreaRole.Page);
  return (
    <Stack gap={4} role="status">
      <Text size="sm">
        Your note on <code>{held.arrived.pick.route}</code> matches none of the project's pages.
        Which page is it for?
      </Text>
      <Group gap="xs">
        <Select
          size="xs"
          aria-label="Page for the note"
          placeholder="Choose a page"
          data={pages.map((area) => ({ value: area.name, label: pageLabel(area) }))}
          onChange={(area) => {
            if (area === null) return;
            placeScratchNote({ client, queryClient, project }, held.arrived, area)
              .then(async (result) => {
                if (!result.placed) {
                  setError(result.reason);
                  return;
                }
                scratchApps.release(held.arrived.pick.id);
                await navigate({ to: '/workbench', search: { task: result.taskId } });
              })
              .catch((failure: unknown) => {
                setError(failure instanceof Error ? failure.message : String(failure));
              });
          }}
        />
        <Button
          size="compact-xs"
          variant="subtle"
          onClick={() => {
            scratchApps.release(held.arrived.pick.id);
            void dropPreviewPicks(project.id, [held.arrived.pick.id], null);
          }}
        >
          Drop the Note
        </Button>
      </Group>
      {error === null ? null : (
        <Text size="xs" c="red">
          {error}
        </Text>
      )}
    </Stack>
  );
}
