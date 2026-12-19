import type { ProjectDto } from '@10db/contracts';
import { Stack, Text, Textarea } from '@mantine/core';
import { useState } from 'react';
import { useLinearReads } from '../../daemon/linear-queries';
import {
  linearNeedsConnect,
  useLinearSignIns,
  useProjectIntegrations,
  useSetLinearReporter,
} from '../../daemon/sign-in-queries';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { LinearConnectionRow } from './linear-connection-row';
import { ProjectLinearConvention } from './project-linear-convention';
import { SettingRow, SettingsCard } from './setting-row';
import { useDraft } from './settings-drafts';

/**
 * Settings › This Project › Linear: one connection and one switch, for reading a task's issue and updating it
 * together. What the updates say and where they move the issue shows only while Linear is connected and on.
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
  const failed = integrations.error ?? reads.error;
  if (failed !== null)
    return (
      <Text size="sm" c="red">
        Couldn't read this project's Linear settings: {failed.message}
      </Text>
    );
  const linear = integrations.data?.linear;
  const value = draft.value;
  if (linear === undefined || value === undefined || reads.data === undefined || signIns.isPending)
    return (
      <PageLoading shape={PageLoadingShape.Cards} rows={1} label="Reading the Linear settings" />
    );
  const signIn = signIns.data?.rows.find((r) => r.accountId === project.accountId);
  const keyed = reads.data.current !== null || reads.data.unavailable;
  const connect =
    !keyed && signIn !== undefined && (linearNeedsConnect(signIn) || connecting) ? signIn : null;
  const active = connect === null && value.on;
  // The daemon answers for the saved switch, so one only just turned on has nothing said about it yet.
  const notes =
    active && linear.on
      ? [linear.blockedBy, linear.through ?? null].filter((line) => line !== null)
      : [];
  return (
    <Stack gap="xl">
      <SettingsCard>
        <LinearConnectionRow
          project={project}
          reads={reads.data}
          signIn={signIn}
          connect={connect}
          on={value.on}
          notes={notes}
          onToggle={(on) => {
            draft.set({ ...value, on });
          }}
          onConnecting={setConnecting}
          onKeyed={() =>
            linear.on ? Promise.resolve() : save.mutateAsync({ on: true, note: linear.note })
          }
        />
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
    </Stack>
  );
}
