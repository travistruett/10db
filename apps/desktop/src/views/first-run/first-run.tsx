import type { AccountId, ProjectDto } from '@10db/contracts';
import { Box, Button, Group, Image, Stack, Stepper, Text, Title } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import appIcon from '../../../app-icon.svg';
import { AccountDrawer } from '../settings/accounts/account-drawer';
import { AddAccountModal } from '../settings/accounts/add-account-modal';
import { useOnboardingActions } from '../../daemon/onboarding-queries';
import { WorkItOut } from '../onboarding/work-it-out';
import { useProjectSetup } from '../project-setup/project-setup';
import { RestoreButton, RestoreReport, useRestoreFlow } from '../data-transfer/restore-from-export';
import { useGithubLoginEnd } from '../../daemon/github-queries';
import { useRecheckSystem } from '../../daemon/queries';
import { useRemoteHost } from '../../hosts/remote-host';
import { GithubSignIn } from '../settings/sign-ins/github-sign-in';
import { SetupItem, SetupSection } from './setup-check';
import { useSetupCheck } from './use-setup-check';

const WELCOME = 0;
const CHECK = 1;
const ADD_PROJECT = 2;

/** The window has no title bar; this strip drags it and clears the traffic lights. */
const DRAG_STRIP_HEIGHT = 44;
const RAIL_WIDTH = 290;
const CONTENT_PADDING = 48;

/** The gh row's Sign In: the same flow as Settings › Integrations, and the tools are checked again when it ends. */
function GhSignIn() {
  const end = useGithubLoginEnd();
  const { mutate: recheck } = useRecheckSystem();
  useEffect(() => {
    if (end?.ok === true) recheck();
  }, [end, recheck]);
  return (
    <Box mt="xs">
      <GithubSignIn label="Sign In" filled={false} />
    </Box>
  );
}

function Welcome() {
  const restore = useRestoreFlow();
  return (
    <>
      <Title order={2}>Welcome to 10db</Title>
      <Text c="dimmed" size="lg">
        Run Claude Code on your repositories, from task to pull request. Setup takes about a minute.
      </Text>
      <Stack gap="xs" align="flex-start" mt="xl">
        <Text size="sm" c="dimmed">
          Moving from another Mac? Restore From Export brings your projects, boards and tasks.
        </Text>
        <RestoreButton flow={restore} />
        <RestoreReport flow={restore} />
      </Stack>
    </>
  );
}

function CheckYourSetup({ check }: { readonly check: ReturnType<typeof useSetupCheck> }) {
  const [adding, setAdding] = useState(false);
  const [signingIn, setSigningIn] = useState<AccountId | null>(null);
  return (
    <Stack gap="lg">
      <Title order={2} mb="xs">
        Check Your Setup
      </Title>
      <SetupSection
        title="Agents"
        onRecheck={check.recheckAgents}
        rechecking={check.rechecking.agents}
      >
        <SetupItem name="Claude Code" row={check.claude}>
          {check.claude.canAddLogin ? (
            <Group gap="xs" mt="xs">
              <Button
                size="xs"
                variant="default"
                onClick={() => {
                  setAdding(true);
                }}
              >
                Add Another Login
              </Button>
            </Group>
          ) : null}
        </SetupItem>
        <SetupItem name="Codex" row={check.codex} />
      </SetupSection>
      <SetupSection
        title="Tools"
        onRecheck={check.recheckTools}
        rechecking={check.rechecking.tools}
      >
        <SetupItem name="git" row={check.git} />
        <SetupItem name="GitHub CLI" row={check.gh}>
          {check.ghSignedOut ? <GhSignIn /> : null}
        </SetupItem>
      </SetupSection>
      <AddAccountModal
        opened={adding}
        onClose={() => {
          setAdding(false);
        }}
        onCreated={setSigningIn}
      />
      <AccountDrawer
        accountId={signingIn}
        opened={signingIn !== null}
        onClose={() => {
          setSigningIn(null);
        }}
      />
    </Stack>
  );
}

/** Leaves the first run; the checklist's work goes on in the background. */
function OpenApp({
  project,
  onDone,
}: {
  readonly project: ProjectDto;
  readonly onDone: () => void;
}) {
  const actions = useOnboardingActions(project.id);
  return (
    <Button
      onClick={() => {
        actions.background.mutate();
        onDone();
      }}
    >
      Open 10db
    </Button>
  );
}

/** What the footer's left end says: a submit error beside the button that caused it, or the login tasks will use. */
function FooterNote({
  error,
  runsAs,
}: {
  readonly error: string | null;
  readonly runsAs: string | null;
}) {
  return (
    <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
      {error ? (
        <Group gap="xs" wrap="nowrap" role="alert">
          <IconAlertTriangle
            size={20}
            stroke={1.5}
            color="var(--mantine-color-red-filled)"
            style={{ flex: 'none' }}
          />
          <Text size="sm" c="red" lineClamp={2} title={error}>
            {error}
          </Text>
        </Group>
      ) : runsAs ? (
        <Text size="sm" c="dimmed" role="status">
          Tasks will run as {runsAs}.
        </Text>
      ) : null}
    </Group>
  );
}

/**
 * The window a fresh install opens on, in place of the app shell: Welcome, a check of Claude Code, git
 * and gh, and the first project. A finished step can be clicked to go back; a later one cannot.
 */
export function FirstRun({
  onCreated,
  created,
  onDone,
}: {
  readonly onCreated: (project: ProjectDto) => void;
  /** The project just added: the step turns into the checklist that works its app out. */
  readonly created: ProjectDto | null;
  /** Leaves the first run for the app; the work goes on in the background. */
  readonly onDone: () => void;
}) {
  const [active, setActive] = useState(WELCOME);
  const check = useSetupCheck(active >= CHECK);
  const setup = useProjectSetup(onCreated);
  const host = useRemoteHost();

  const canContinue =
    active === WELCOME ||
    (active === CHECK && check.canContinue) ||
    (active === ADD_PROJECT && setup.canSubmit);
  const advance = () => {
    if (active === ADD_PROJECT) setup.submit();
    else setActive(active + 1);
  };

  return (
    <Box h="100vh" style={{ display: 'flex', flexDirection: 'column' }}>
      <Box h={DRAG_STRIP_HEIGHT} data-tauri-drag-region style={{ flex: 'none' }} />
      <Group align="stretch" gap={0} wrap="nowrap" style={{ flex: 1, minHeight: 0 }}>
        <Stack
          w={RAIL_WIDTH}
          p="xl"
          pt="md"
          gap={36}
          style={{ flex: 'none', borderRight: '1px solid var(--mantine-color-default-border)' }}
        >
          <Group gap="sm">
            <Image src={appIcon} alt="" w={40} h={40} />
            <Text fw={700} size="xl">
              10db
            </Text>
          </Group>
          <Stepper
            active={active}
            // No step back while the project is being added, or after: its checklist is then the only screen.
            {...(created === null && !setup.pending ? { onStepClick: setActive } : {})}
            orientation="vertical"
            allowNextStepsSelect={false}
            size="sm"
          >
            <Stepper.Step label="Welcome" description="What 10db does" />
            <Stepper.Step label="Check Your Setup" description="Agents, git, gh" />
            <Stepper.Step
              label="Add a Project"
              description={`A repository on ${host?.name ?? 'this Mac'}`}
            />
          </Stepper>
        </Stack>

        <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
          <Stack p={CONTENT_PADDING} gap="md" style={{ flex: 1, overflow: 'auto' }}>
            {created === null && active === WELCOME ? <Welcome /> : null}
            {created === null && active === CHECK ? <CheckYourSetup check={check} /> : null}
            {created !== null ? (
              <Stack gap="lg">
                <Title order={2} mb="xs">
                  {`Setting up ${created.name}'s app`}
                </Title>
                <WorkItOut projectId={created.id} place="add_project" onBackground={onDone} />
              </Stack>
            ) : null}
            {created === null && active === ADD_PROJECT ? (
              <Stack gap="lg">
                <Title order={2} mb="xs">
                  Add a Project
                </Title>
                {setup.fields}
              </Stack>
            ) : null}
          </Stack>

          <Group
            justify="space-between"
            wrap="nowrap"
            px={CONTENT_PADDING}
            py="md"
            style={{ flex: 'none', borderTop: '1px solid var(--mantine-color-default-border)' }}
          >
            <FooterNote
              error={active === ADD_PROJECT ? setup.error : null}
              runsAs={active === CHECK ? check.runsAs : null}
            />
            <Group gap="sm" wrap="nowrap" style={{ flex: 'none' }}>
              {created !== null ? <OpenApp project={created} onDone={onDone} /> : null}
              {created === null && active > WELCOME ? (
                <Button
                  variant="default"
                  disabled={setup.pending}
                  onClick={() => {
                    setActive(active - 1);
                  }}
                >
                  Back
                </Button>
              ) : null}
              {created === null ? (
                <Button onClick={advance} disabled={!canContinue} loading={setup.pending}>
                  {active === WELCOME
                    ? 'Get Started'
                    : active === ADD_PROJECT
                      ? 'Create Project'
                      : 'Continue'}
                </Button>
              ) : null}
            </Group>
          </Group>
        </Stack>
      </Group>
    </Box>
  );
}
