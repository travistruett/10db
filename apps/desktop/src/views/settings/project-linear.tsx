import { LinearVia, type LinearSignInRowDto, type ProjectDto } from '@10db/contracts';
import { Accordion, Group, Stack, Switch, Text, Textarea } from '@mantine/core';
import { useState } from 'react';
import { useLinearReads } from '../../daemon/linear-queries';
import {
  linearNeedsConnect,
  useLinearSignIns,
  useProjectIntegrations,
  useSetLinearReporter,
} from '../../daemon/sign-in-queries';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { ConnectionStatus, ConnectionTone } from './connection-status';
import { ProjectLinearConvention } from './project-linear-convention';
import { ProjectLinearReads } from './project-linear-reads';
import { SettingRow, SettingsCard } from './setting-row';
import { useDraft } from './settings-drafts';
import { ConnectLinearButton } from './sign-ins/project-rows';

const ADVANCED = 'advanced';

/** How the project's account reaches Linear, in words; an account that was not read is not called connected. */
function connection(row: LinearSignInRowDto): { tone: ConnectionTone; label: string } {
  if (row.via === LinearVia.Connector)
    return { tone: ConnectionTone.Works, label: 'Through claude.ai' };
  if (row.via === LinearVia.Server && row.signedIn === true)
    return { tone: ConnectionTone.Works, label: 'Connected' };
  return { tone: ConnectionTone.Off, label: 'Not checked yet' };
}

/**
 * Settings › This Project › Linear: one connection and one switch, for reading a task's issue and updating it
 * together. What the updates say and where they move the issue shows only while Linear is connected and on. The
 * optional read key is under Advanced, and stays in reach while one is saved.
 */
export function ProjectLinear({ project }: { readonly project: ProjectDto }) {
  const integrations = useProjectIntegrations(project.id);
  const signIns = useLinearSignIns();
  const reads = useLinearReads(project.id);
  const save = useSetLinearReporter(project.id);
  const [connecting, setConnecting] = useState(false);
  const saved = integrations.data?.linear;
  const draft = useDraft({
    saved:
      saved === undefined
        ? undefined
        : { on: saved.on, note: saved.note, convention: saved.convention },
    save: (value) => save.mutateAsync(value),
  });
  if (integrations.isError)
    return (
      <Text size="sm" c="red">
        Couldn't read this project's Linear settings: {integrations.error.message}
      </Text>
    );
  const linear = integrations.data?.linear;
  const value = draft.value;
  if (linear === undefined || value === undefined || signIns.isPending || reads.isPending)
    return (
      <PageLoading shape={PageLoadingShape.Cards} rows={1} label="Reading the Linear settings" />
    );
  const row = signIns.data?.rows.find((r) => r.accountId === project.accountId);
  const connect = row !== undefined && (linearNeedsConnect(row) || connecting) ? row : null;
  const active = connect === null && value.on;
  // What the daemon says about the saved switch: a switch only just turned on has no answer yet.
  const said = active && linear.on ? [linear.blockedBy, linear.through ?? null] : [];
  const notes = said.filter((line) => line !== null);
  const state = row === undefined ? null : connection(row);
  // A key that can't be read counts as saved: it holds reads back until it is replaced or disconnected.
  const keySaved = reads.isError || reads.data.current !== null || reads.data.unavailable;
  return (
    <Stack gap="xl">
      <SettingsCard>
        <SettingRow
          label="Use Linear"
          description="Builds read a task's linked issue, then comment on it and move its status."
          help="Linear works through this project's agent account. Reading and updating go together, so an issue never falls behind its task."
          {...(notes.length === 0
            ? {}
            : {
                below: (
                  <Text size="xs" c="dimmed">
                    {notes.join(' ')}
                  </Text>
                ),
              })}
        >
          <Group justify="flex-end" gap="md" wrap="nowrap">
            {connect !== null ? (
              <ConnectLinearButton
                project={project}
                row={connect}
                onStarted={() => {
                  setConnecting(true);
                }}
                onFinished={() => {
                  setConnecting(false);
                }}
              />
            ) : (
              <>
                {state === null || !value.on ? null : (
                  <ConnectionStatus tone={state.tone} label={state.label} />
                )}
                <Switch
                  aria-label="Use Linear"
                  checked={value.on}
                  onChange={(event) => {
                    draft.set({ ...value, on: event.currentTarget.checked });
                  }}
                />
              </>
            )}
          </Group>
        </SettingRow>
        {active ? (
          <SettingRow
            label="Update Note"
            description="Anything the comments should say or leave out."
            stacked
          >
            <Textarea
              aria-label="Update Note"
              autosize
              minRows={2}
              placeholder="Optional: e.g. keep it to two sentences, with no file names"
              value={value.note}
              onChange={(event) => {
                draft.set({ ...value, note: event.currentTarget.value });
              }}
            />
          </SettingRow>
        ) : null}
      </SettingsCard>
      {active ? (
        <ProjectLinearConvention
          projectId={project.id}
          on={linear.on}
          convention={value.convention}
          read={linear.conventionRead ?? null}
          onEdit={(convention) => {
            draft.set({ ...value, convention });
          }}
          // Confirming saves the read at once, beside what is saved now: the page's other edits wait for Save.
          onConfirm={(found) =>
            save.mutateAsync({ on: linear.on, note: linear.note, convention: found })
          }
        />
      ) : null}
      {active || keySaved ? (
        <Accordion variant="contained" radius="md" defaultValue={keySaved ? ADVANCED : null}>
          <Accordion.Item value={ADVANCED}>
            <Accordion.Control>Advanced</Accordion.Control>
            <Accordion.Panel>
              <ProjectLinearReads projectId={project.id} />
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      ) : null}
    </Stack>
  );
}
