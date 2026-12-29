import type { ProjectDto } from '@10db/contracts';
import { Stack, Switch } from '@mantine/core';
import { useFrictionLog, useSetFrictionLog } from '../../daemon/friction-queries';
import { SettingRow } from './setting-row';
import { useDraft } from './settings-drafts';

export const FRICTION_LOG_LABEL = 'Log 10db Friction';

/**
 * Whether 10db logs what got in the project's way and reviews it each night. On until the builder turns
 * it off.
 */
export function FrictionLogSetting({ project }: { readonly project: ProjectDto }) {
  const setting = useFrictionLog(project.id);
  const set = useSetFrictionLog(project.id);
  const on = useDraft({
    saved: setting.data?.on,
    save: (value: boolean) => set.mutateAsync(value),
  });
  return (
    <SettingRow
      label={FRICTION_LOG_LABEL}
      description="Notes what got in a session's way and proposes fixes."
      help="10db logs refused calls, sandbox failures and short notes from sessions, and counts repeats. Each night, one question on the project's account sorts what is new and puts at most three proposed tasks in one Inbox card; none is made unless you say so, and none starts by itself. File contents, command lines and keys are never logged. Off, nothing is logged or reviewed."
    >
      <Stack gap={4} align="flex-end">
        <Switch
          aria-label={FRICTION_LOG_LABEL}
          checked={on.value ?? false}
          disabled={setting.data === undefined}
          onChange={(event) => {
            on.set(event.currentTarget.checked);
          }}
        />
      </Stack>
    </SettingRow>
  );
}
