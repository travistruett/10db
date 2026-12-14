import type { KeptOffHookDto, ProjectId } from '@10db/contracts';
import { Button, Code, Stack, Text } from '@mantine/core';
import { useAskAgainHook } from '../../../daemon/trust-queries';
import { SettingRow, SettingsCard } from '../setting-row';

/** A hook as its card named it: its event, then its matcher when it has one. */
function hookLabel(hook: KeptOffHookDto): string {
  return hook.matcher === '' ? hook.event : `${hook.event} · ${hook.matcher}`;
}

/**
 * The hooks of the project's `.claude/settings.json` the builder kept off until they change, each whole as its
 * card showed it, and Ask Again. Hidden when none is kept off. A hook approved too stays off; Ask Again waits
 * until its approval is removed, so clearing the refusal never runs it unasked.
 */
export function KeptOffHooks({
  projectId,
  hooks,
}: {
  readonly projectId: ProjectId;
  readonly hooks: readonly KeptOffHookDto[];
}) {
  const askAgain = useAskAgainHook(projectId);
  if (hooks.length === 0) return null;
  return (
    <SettingsCard
      title="Kept Off"
      description="Repo hooks you kept off until they change. They don't run in this project's sandboxed sessions, and their card doesn't come back. Ask Again brings the card back at the next session; it runs nothing."
    >
      {hooks.map((hook) => {
        const label = hookLabel(hook);
        return (
          <SettingRow
            key={hook.hash}
            label={label}
            description={
              <Stack gap={4}>
                <Code style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                  {hook.summary}
                </Code>
                {hook.approved ? (
                  <Text size="xs" c="dimmed">
                    Approved too, so it stays off. Remove its approval above first.
                  </Text>
                ) : null}
              </Stack>
            }
          >
            <Button
              variant="default"
              size="compact-sm"
              aria-label={`Ask again about ${label}`}
              disabled={hook.approved}
              loading={askAgain.isPending && askAgain.variables === hook.hash}
              onClick={() => {
                askAgain.mutate(hook.hash);
              }}
            >
              Ask Again
            </Button>
          </SettingRow>
        );
      })}
      {askAgain.isError ? (
        <Text size="xs" c="red" px="md" py="xs">
          {askAgain.error.message}
        </Text>
      ) : null}
    </SettingsCard>
  );
}
