import {
  AreaRole,
  pageAreaOfRoute,
  pageLabel,
  TaskPreviewState,
  type AppAnswer,
  type AppBudgetAsk,
  type ProjectViewDto,
} from '@10db/contracts';
import { Box, Button, Code, Group, Popover, Select, Stack, Text, Tooltip } from '@mantine/core';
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
 * Preview <base branch>, on the start page: the project's app at its base branch, run in a scratch copy and shown in
 * the Preview, with what it does and what starting it costs in the button's tooltip, so the header stays one row. Its first note opens a
 * pass on the page it marks. A memory ask, when starting needs one, opens under the button.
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
        route: opened.route,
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
  const branch = app.data?.baseBranch ?? '';
  const cost =
    state === TaskPreviewState.Stopped && app.data?.expect != null
      ? ` (${app.data.expect.sentence.charAt(0).toLowerCase()}${app.data.expect.sentence.slice(1)})`
      : '';
  const what =
    branch === ''
      ? `Runs the app in a fresh copy${cost} and opens it in the Preview. Mark up any page to start a pass on it.`
      : `Runs ${branch} in a fresh copy${cost} and opens it in the Preview. Mark up any page to start a pass on it.`;
  const button = (
    <Button
      variant="default"
      size="xs"
      disabled={open.isPending || waiting}
      onClick={() => {
        run();
      }}
    >
      {waiting ? (
        'Waiting for memory…'
      ) : open.isPending ? (
        'Opening…'
      ) : branch === '' ? (
        'Preview the App'
      ) : (
        <>
          Preview&nbsp;
          <Code bg="transparent" p={0} fz="inherit">
            {branch}
          </Code>
        </>
      )}
    </Button>
  );
  return (
    <Tooltip
      label={<span data-testid="open-app-cost">{what}</span>}
      disabled={ask !== null}
      withArrow
      multiline
      w={300}
    >
      <Box component="span" display="inline-flex">
        <Popover
          opened={ask !== null}
          onChange={(opened) => {
            if (!opened) setAsk(null);
          }}
          position="bottom-end"
          withArrow
          width={320}
        >
          <Popover.Target>{button}</Popover.Target>
          <Popover.Dropdown>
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
          </Popover.Dropdown>
        </Popover>
      </Box>
    </Tooltip>
  );
}

/** A note made in Preview the App whose route matches no page: it asks which page the note is for. */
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
        Your note on <code>{held.arrived.pick.route}</code>{' '}
        {pageAreaOfRoute(held.arrived.pick.route, project.areas) === null
          ? "matches none of the project's pages."
          : 'is still waiting.'}{' '}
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
                  if (!result.removed) setError(result.reason);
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
