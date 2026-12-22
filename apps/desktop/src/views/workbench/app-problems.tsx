import {
  AppPreviewHealthState,
  AppPreviewStep,
  OnboardingState,
  PassLackKind,
  type PassStartDto,
  type ProjectViewDto,
} from '@10db/contracts';
import { Anchor, Box, Button, Popover, Stack, Text } from '@mantine/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { isRunning, useAppStatuses } from '../../daemon/onboarding-queries';
import { useProjectCommands } from '../../daemon/screen-queries';
import { workItOutLine } from '../onboarding/work-it-out-line';
import { SettingsSectionKey } from '../settings/sections';

/** A thing wrong with the project's app: its name for the button, what to say about it, and the way to its fix. */
interface AppProblem {
  readonly name: string;
  readonly words: string;
  readonly fix: string;
  /** The settings section that fixes it; null opens the app's setup on this page. */
  readonly section: SettingsSectionKey | null;
  /** Something failed, as against something left to do. */
  readonly failed: boolean;
}

const STEP_FAILS: Readonly<Record<AppPreviewStep, string>> = {
  [AppPreviewStep.ProjectFile]: '10db.json not used',
  [AppPreviewStep.Setup]: 'Setup fails',
  [AppPreviewStep.Start]: 'App start fails',
  [AppPreviewStep.SignIn]: 'Sign-in fails',
  [AppPreviewStep.Teardown]: 'Cleanup fails',
};

/** What is wrong with the project's app, failures first. A check nobody has run yet is not a problem. */
function useAppProblems(
  project: ProjectViewDto,
  start: PassStartDto | undefined,
  setupOpen: boolean,
): readonly AppProblem[] {
  const health = useProjectCommands(project.id).data?.health;
  const status = useAppStatuses().data?.find((row) => row.projectId === project.id);
  const problems: AppProblem[] = [];
  // While the setup is open its own card says it all.
  const setup =
    status === undefined || status.state === null || setupOpen
      ? null
      : workItOutLine(status.state, status.health);
  if (setup !== null && status !== undefined)
    problems.push({
      name: isRunning(status.state)
        ? 'Setting up the app'
        : status.state === OnboardingState.Failed
          ? 'App setup failed'
          : 'App setup not committed',
      words:
        status.state === OnboardingState.Proved
          ? 'The app setup works and is not committed yet.'
          : setup.words,
      fix: setup.action,
      section: null,
      failed: status.state === OnboardingState.Failed,
    });
  if (health?.state === AppPreviewHealthState.Failing)
    problems.push({
      name: health.step === null ? 'App preview fails' : STEP_FAILS[health.step],
      words: health.sentence,
      fix: 'Open App Commands',
      section: SettingsSectionKey.PagesAndPictures,
      failed: true,
    });
  const lacks = new Set(start?.lacks.map((lack) => lack.kind));
  if (lacks.has(PassLackKind.DockerOff))
    problems.push({
      name: 'Docker is off',
      words: 'Docker is off, and the gate needs it.',
      fix: 'Docker Settings',
      section: SettingsSectionKey.NetworkHosts,
      failed: false,
    });
  if (!project.sandboxLoopback)
    problems.push({
      name: 'Localhost is off',
      words: 'App servers need Allow Localhost.',
      fix: 'Open Sandbox',
      section: SettingsSectionKey.NetworkHosts,
      failed: false,
    });
  if (lacks.has(PassLackKind.NoAppUrl))
    problems.push({
      name: 'No app address',
      words: 'Preview and pictures need an app address or a copy start command.',
      fix: 'Set Up Local Preview',
      section: SettingsSectionKey.PagesAndPictures,
      failed: false,
    });
  return [...problems.filter((p) => p.failed), ...problems.filter((p) => !p.failed)];
}

/**
 * What is wrong with the project's app, as one small button beside the page's settings: it names the worst and
 * counts the rest, and opens to each one's words and fix. With nothing wrong it draws nothing.
 */
export function AppProblems({
  project,
  start,
  setupOpen,
}: {
  readonly project: ProjectViewDto;
  /** What Start Pass says the project lacks; undefined until read. */
  readonly start: PassStartDto | undefined;
  /** Whether the app's setup is open on this page. */
  readonly setupOpen: boolean;
}) {
  const navigate = useNavigate();
  const problems = useAppProblems(project, start, setupOpen);
  const [worst] = problems;
  if (worst === undefined) return null;
  const more = problems.length - 1;
  return (
    <Popover width={340} position="bottom-end" withArrow withinPortal>
      <Popover.Target>
        <Button
          variant="default"
          size="xs"
          leftSection={
            <Box
              aria-hidden
              w={8}
              h={8}
              bg={worst.failed ? 'red.6' : 'yellow.6'}
              style={{ borderRadius: '50%' }}
            />
          }
        >
          {more === 0 ? worst.name : `${worst.name} +${String(more)}`}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="md">
          {problems.map(({ name, words, fix, section }) => (
            <Stack key={name} gap={4} align="flex-start">
              <Text size="sm">{words}</Text>
              {section === null ? (
                <Anchor
                  component="button"
                  type="button"
                  size="sm"
                  onClick={() => {
                    void navigate({
                      to: '/workbench',
                      // Keeps the Workbench's other params (task, tasks, goal) and opens the checklist.
                      search: (prev) => ({ ...prev, workItOut: true as const }),
                    });
                  }}
                >
                  {fix}
                </Anchor>
              ) : (
                <Anchor
                  size="sm"
                  renderRoot={(props) => (
                    <Link {...props} to="/settings/$section" params={{ section }} />
                  )}
                >
                  {fix}
                </Anchor>
              )}
            </Stack>
          ))}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
