import { OnboardingRowState, OnboardingState, type OnboardingRunDto } from '@10db/contracts';
import { Button, Group, Loader, Paper, Stack, Text, Title } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import {
  isRunning,
  useAppStatuses,
  useOnboarding,
  useOnboardingActions,
} from '../../daemon/onboarding-queries';
import { elapsedWords } from '../onboarding/elapsed-words';
import { Mark, summaryOf } from '../onboarding/rows';
import { appNeedsSetup } from '../onboarding/work-it-out-line';
import { stoppedAt } from '../onboarding/stopped-at';
import type { ProjectViewDto } from '@10db/contracts';

/** Whether a project's app still needs setting up, read live: false until the statuses are read. */
export function useAppNeedsSetup(project: ProjectViewDto): boolean {
  const status = useAppStatuses().data?.find((s) => s.projectId === project.id);
  const why = useOnboarding(project.id).data?.why ?? null;
  return status !== undefined && appNeedsSetup(status.state, status.health, why);
}

/** The step that works now, else the last one that did. */
function currentRow(run: OnboardingRunDto) {
  return (
    run.rows.find(
      (row) => row.state === OnboardingRowState.Running || row.state === OnboardingRowState.Fixing,
    ) ?? run.rows.findLast((row) => row.state !== OnboardingRowState.Waiting)
  );
}

/**
 * The start page's card for an app that isn't set up: what Set Up the App does, then, while it runs, the step it is
 * on, or, once it failed, what failed. It goes away when the app is proved, and Start Pass enables.
 */
export function SetupCard({
  project,
  open,
}: {
  readonly project: ProjectViewDto;
  /** Whether the checklist is open above the page, which then says it all. */
  readonly open: boolean;
}) {
  const navigate = useNavigate();
  const needs = useAppNeedsSetup(project);
  const run = useOnboarding(project.id).data ?? null;
  const actions = useOnboardingActions(project.id);
  if (!needs || open) return null;
  const showChecklist = () => {
    void navigate({
      to: '/workbench',
      search: (prev) => ({ ...prev, workItOut: true as const }),
    });
  };
  const row = run === null ? undefined : currentRow(run);
  const working = run !== null && isRunning(run.state);
  const failed = run !== null && run.state === OnboardingState.Failed;
  return (
    <Paper withBorder radius="md" p="lg" data-setup-card role="region" aria-label="Set up the app">
      <Stack gap="sm">
        <Title order={3} size="h4">
          {`Set up ${project.name} for the Workbench`}
        </Title>
        {run !== null && working && row !== undefined ? (
          <Group gap="sm" wrap="nowrap" justify="space-between" data-setup-card-step>
            <Group gap="sm" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
              <Mark state={row.state} />
              <Text size="sm" fw={500} style={{ flexShrink: 0 }}>
                {row.label}
              </Text>
              <Text size="xs" c="dimmed" truncate="end">
                {summaryOf(row, run)}
              </Text>
            </Group>
            <Group gap="sm" wrap="nowrap">
              <Text size="xs" c="dimmed" ff="monospace">
                {row.elapsedMs === null ? '' : elapsedWords(row.elapsedMs)}
              </Text>
              <Button variant="default" onClick={showChecklist}>
                Open Checklist
              </Button>
            </Group>
          </Group>
        ) : working ? (
          <Group gap="sm">
            <Loader size="xs" aria-hidden />
            <Button variant="default" onClick={showChecklist}>
              Open Checklist
            </Button>
          </Group>
        ) : failed ? (
          <>
            <Text size="sm" c="dimmed">
              {stoppedAt(run.failure?.step ?? null)} The checklist has the details.
            </Text>
            <Group gap="sm">
              <Button
                loading={actions.retry.isPending}
                onClick={() => {
                  actions.retry.mutate();
                  showChecklist();
                }}
              >
                Set Up Again
              </Button>
              <Button variant="default" onClick={showChecklist}>
                Open Checklist
              </Button>
            </Group>
          </>
        ) : (
          <>
            <Text size="sm" c="dimmed">
              10db starts the app in a copy, signs in and takes a first picture, usually 2–5
              minutes.
            </Text>
            <Group>
              <Button
                loading={actions.start.isPending}
                onClick={() => {
                  actions.start.mutate(true);
                  showChecklist();
                }}
              >
                Set Up the App
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Paper>
  );
}
