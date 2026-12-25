import type { ApprovedHookDto, ProjectId } from '@10db/contracts';
import { Button, Code, Text } from '@mantine/core';
import { useRevokeHook } from '../../../daemon/trust-queries';
import { SettingRow, SettingsCard } from '../setting-row';

/** A hook as its approval card named it: its event, then its matcher when it has one. */
export function hookLabel(hook: Pick<ApprovedHookDto, 'event' | 'matcher'>): string {
  return hook.matcher === '' ? hook.event : `${hook.event} · ${hook.matcher}`;
}

/**
 * The hooks of the project's `.claude/settings.json` the builder approved, each whole as its card showed it
 * when approved, and Remove. Hidden when none is approved: a waiting hook is on its card, not here.
 */
export function ApprovedHooks({
  projectId,
  hooks,
}: {
  readonly projectId: ProjectId;
  readonly hooks: readonly ApprovedHookDto[];
}) {
  const revoke = useRevokeHook(projectId);
  if (hooks.length === 0) return null;
  return (
    <SettingsCard
      title="Repo Hooks"
      description="From this project's .claude/settings.json, as you approved them. Remove one and its next session leaves it out and asks again."
    >
      {hooks.map((hook) => {
        const label = hookLabel(hook);
        return (
          <SettingRow
            key={hook.hash}
            label={label}
            description={
              <Code style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{hook.summary}</Code>
            }
          >
            <Button
              variant="default"
              size="compact-sm"
              aria-label={`Remove ${label}`}
              loading={revoke.isPending && revoke.variables === hook.hash}
              onClick={() => {
                revoke.mutate(hook.hash);
              }}
            >
              Remove
            </Button>
          </SettingRow>
        );
      })}
      {revoke.isError ? (
        <Text size="xs" c="red" px="md" py="xs">
          {revoke.error.message}
        </Text>
      ) : null}
    </SettingsCard>
  );
}
