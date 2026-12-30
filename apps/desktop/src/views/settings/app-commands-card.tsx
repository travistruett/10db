import {
  AppPreviewStep,
  CommandRunPlace,
  CommandTestStep,
  copyStartCommand,
  fileRunsCopies,
  isCopyOnlyCommand,
  PROJECT_FILE_NAME,
  type CommandRunDto,
  type ProjectDto,
} from '@10db/contracts';
import { useState } from 'react';
import { Box, Button, Code, Group, Image, Stack, Switch, Text, Textarea } from '@mantine/core';
import {
  useCommandsShot,
  useProjectCommands,
  useTestProjectCommands,
} from '../../daemon/screen-queries';
import { AppBudgetAskView } from '../../shell/app-budget-ask';
import { fromNow, useNow } from '../../shell/relative';
import { WorkItOut } from '../onboarding/work-it-out';
import { AppPreviewHealthLine } from './app-preview-health-line';
import { settingsCommands } from './general-values';
import { MONO_INPUT, type useProjectFields } from './project-fields-state';
import { SettingRow, SettingsCard } from './setting-row';
import { SignInCheck } from './sign-in-check';

// The project's three app commands, one per intent: start the app, sign in, tear a copy down. Each is
// told TENDB_PLACE (folder or copy), TENDB_APP_URL and PORT and adapts by itself, so there is no
// copy variant to fill in. A command the repository's 10db.json names is shown read-only; the others are
// edited here. Each shows its last real run, as the file's setup action does, and Test in a Copy runs all
// three in a throwaway copy of the committed HEAD. The file is read from origin's base branch.

type Fields = ReturnType<typeof useProjectFields>;

const ENV_HELP =
  "It is told TENDB_PLACE (folder or copy: branch on it), TENDB_APP_URL (where the app should answer) and PORT, and in a copy TENDB_COPY_ID (the copy's 12-character id, for names; unset outside a copy), and must adapt to them: in a copy, start, sign in to and remove only that copy's own app and data. It runs under the gate's sandbox and must be safe to repeat. 10db fills it in when a new project's repository has a make target or package.json script named for it.";

const START_HELP = `Brings your app up, such as make up. In your folder it runs when a picture or the dev login finds nothing answering at the app address. With Copies Run Their Own App on, each copy runs it too, so pictures of its work are taken before it lands; it may print the copy's address last, or serve at TENDB_APP_URL. ${ENV_HELP}`;

const FOLDER_START_HELP = `Brings your app up, such as make up. It runs in your folder when a picture or the dev login finds nothing answering at the app address. Copies never run it: ${PROJECT_FILE_NAME}'s copy profile starts them. It is told TENDB_PLACE (folder), TENDB_APP_URL (where the app should answer) and PORT, and runs under the gate's sandbox.`;

const SIGN_IN_HELP = `Prints one address on the app that signs a browser in, for pictures of pages that need a sign-in. It must create its fictional user if that user is missing, run only against the dev database and print one sign-in URL or path. Never sign in as a user your tests or e2e cleanup delete. 10db checks it when the app address or the command changes, when the daemon starts and once a day, and raises one Inbox card while it fails. ${ENV_HELP}`;

const TEARDOWN_HELP = `Runs when a copy is retired, in a fresh checkout of the commit the copy was cut from, with TENDB_COPY_NAME set too: stop the copy's app and drop its databases. It never runs without a copy id. ${ENV_HELP}`;

const SWITCH_HELP =
  "On, each copy starts its own app with the App Start Command, so its pictures are taken before it lands. Off, a copy's pictures are taken in your app once its work lands there.";

const PROFILE_SWITCH_HELP = `Each copy starts its own app through ${PROJECT_FILE_NAME}'s copy profile, so its pictures are taken before it lands.`;

const STEP_WORDS: Readonly<Record<CommandTestStep, string>> = {
  [CommandTestStep.Copy]: 'Cutting a copy…',
  [CommandTestStep.Start]: 'Starting the app in the copy…',
  [CommandTestStep.SignIn]: 'Signing in to the copy…',
  [CommandTestStep.Teardown]: 'Tearing the copy down…',
  [CommandTestStep.Wait]: 'Waiting for memory…',
};

/** What each intent's line says when its last run passed, by where it ran. Each is a whole phrase,
 * because the words around the place differ by intent. */
const PASSED_WORDS = {
  setup: {
    [CommandRunPlace.Copy]: 'Ran in a copy',
    [CommandRunPlace.Folder]: 'Ran in your folder',
  },
  start: {
    [CommandRunPlace.Copy]: 'Started in a copy',
    [CommandRunPlace.Folder]: 'Started in your folder',
  },
  signIn: {
    [CommandRunPlace.Copy]: 'Signed in to a copy',
    [CommandRunPlace.Folder]: "Signed in to your folder's app",
  },
  teardown: {
    [CommandRunPlace.Copy]: 'Tore down a copy',
    [CommandRunPlace.Folder]: 'Tore down in your folder',
  },
} as const satisfies Readonly<Record<string, Readonly<Record<CommandRunPlace, string>>>>;

type Intent = keyof typeof PASSED_WORDS;

/** What any intent's line says when its last run failed, by where it ran. */
const FAILED_WORDS: Readonly<Record<CommandRunPlace, string>> = {
  [CommandRunPlace.Copy]: 'Failed in a copy',
  [CommandRunPlace.Folder]: 'Failed in your folder',
};

/** "Signed in to a copy 4 min ago", or the failure with its last lines. */
function LastRun({
  intent,
  run,
  now,
}: {
  readonly intent: Intent;
  readonly run: CommandRunDto | null;
  readonly now: number;
}) {
  if (run === null)
    return (
      <Text size="xs" c="dimmed">
        Not run yet
      </Text>
    );
  if (run.ok)
    return (
      <Text
        size="xs"
        c="dimmed"
      >{`${PASSED_WORDS[intent][run.where]} ${fromNow(run.at, now)}`}</Text>
    );
  return (
    <Stack gap={4}>
      <Text size="xs" c="red">
        {`${FAILED_WORDS[run.where]} ${fromNow(run.at, now)}: ${run.problem ?? 'no reason given'}`}
      </Text>
      {run.output === '' ? null : (
        <Code block fz="xs">
          {run.output}
        </Code>
      )}
    </Stack>
  );
}

/** Test in a Copy, its running step, and the picture of the signed-in page. */
function TestInCopy({
  project,
  unsaved,
}: {
  readonly project: ProjectDto;
  readonly unsaved: boolean;
}) {
  const commands = useProjectCommands(project.id);
  const test = useTestProjectCommands(project.id);
  const shotAt = commands.data?.shotAt ?? null;
  const shot = useCommandsShot(project.id, shotAt);
  const now = useNow();
  const testing = commands.data?.testing ?? null;
  const [dismissed, setDismissed] = useState<string | null>(null);
  const profiled = (project.repoFile?.copy ?? null) !== null;
  // The test runs the copy's app whatever the switch says, and a copy profile needs no start command.
  const why =
    copyStartCommand({ ...project, copiesRunApp: true }) === null
      ? 'Set an app start command first'
      : unsaved
        ? 'Save your changes first: the test runs what is saved'
        : null;
  return (
    <Stack gap="xs" align="flex-start">
      <Group gap="sm">
        <Button
          variant="default"
          size="xs"
          loading={test.isPending || testing !== null}
          disabled={why !== null}
          onClick={() => {
            test.mutate();
          }}
        >
          Test in a Copy
        </Button>
        <Text size="xs" c="dimmed">
          {why ?? (testing === null ? null : STEP_WORDS[testing])}
        </Text>
      </Group>
      <Text size="xs" c="dimmed">
        Tests the committed HEAD in a throwaway copy: start, sign in, picture the first page, tear
        down.
        {profiled || project.copiesRunApp
          ? null
          : ' With Copies Run Their Own App off, a start command that ignores TENDB_PLACE and PORT can restart your own stack.'}
      </Text>
      {commands.data?.testAsk == null ||
      testing !== null ||
      dismissed === commands.data.testAsk.sentence ? null : (
        <AppBudgetAskView
          ask={commands.data.testAsk}
          busy={test.isPending}
          onAnswer={(answer) => {
            test.mutate(answer);
          }}
          onCancel={() => {
            setDismissed(commands.data?.testAsk?.sentence ?? null);
          }}
        />
      )}
      {commands.data?.testProblem == null ? null : (
        <Text size="sm" c="red">
          {commands.data.testProblem}
        </Text>
      )}
      {test.error === null ? null : (
        <Text size="sm" c="red">
          {test.error.message}
        </Text>
      )}
      {shotAt === null || shot.data === undefined ? null : (
        <Stack gap={4}>
          <Image
            src={shot.data}
            alt="The app's first page, signed in"
            w={320}
            radius="sm"
            style={{ border: '1px solid var(--mantine-color-default-border)' }}
          />
          <Text size="xs" c="dimmed">{`Signed-in page, ${fromNow(shotAt, now)}`}</Text>
        </Stack>
      )}
    </Stack>
  );
}

/** An action the repository's file names: read-only, with its name and where it comes from. */
function FromFile({
  label,
  action,
  url,
}: {
  readonly label: string;
  readonly action: { readonly name: string; readonly command: string };
  readonly url?: string | undefined;
}) {
  return (
    <Stack gap={4}>
      <Textarea
        aria-label={label}
        readOnly
        variant="filled"
        autosize
        minRows={1}
        styles={MONO_INPUT}
        value={action.command}
      />
      <Text size="xs" c="dimmed">{`${action.name}, from ${PROJECT_FILE_NAME}`}</Text>
      {url === undefined ? null : (
        <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{`Preview at ${url}`}</Text>
      )}
    </Stack>
  );
}

/** App Start, the copies switch, Dev Login and Copy Teardown, each with its last run, and the test. */
export function AppCommandsCard({
  project,
  fields,
}: {
  readonly project: ProjectDto;
  readonly fields: Fields;
}) {
  const { values, errors, set } = fields;
  const commands = useProjectCommands(project.id);
  const now = useNow();
  const runs = commands.data?.runs;
  const file = project.repoFile;
  const stored = settingsCommands(project);
  const unsaved =
    values.appUrl.trim() !== (project.appUrl ?? '') ||
    values.appStartCommand.trim() !== (stored.appStartCommand ?? '') ||
    values.devLoginCommand.trim() !== (stored.devLoginCommand ?? '') ||
    values.copyTeardownCommand.trim() !== (stored.copyTeardownCommand ?? '') ||
    values.copiesRunApp !== stored.copiesRunApp;
  const profile = file?.copy ?? null;
  // The file keeps the switch on whatever Settings says.
  const onByFile = file != null && fileRunsCopies(file, project.copyTeardownCommand);
  const onBecause =
    profile !== null
      ? `${PROJECT_FILE_NAME} has a copy profile`
      : project.copyTeardownCommand !== null
        ? `${PROJECT_FILE_NAME} names the app`
        : 'setup started your app in a copy and nothing was left behind';
  // Setup ran the app without these, so an empty one is an answer, not a gap to fill.
  const proved = (file?.provedAt ?? null) !== null;
  const notNeeded = (key: 'devLoginCommand' | 'copyTeardownCommand'): boolean =>
    proved &&
    project[key] === null &&
    values[key].trim() === '' &&
    !(key === 'devLoginCommand' && profile?.signIn !== undefined);
  const command = (
    label: string,
    key: 'appStartCommand' | 'devLoginCommand' | 'copyTeardownCommand',
    placeholder: string,
    empty = 'Not set',
  ) => (
    <Stack gap={4}>
      <Textarea
        aria-label={label}
        placeholder={placeholder}
        autosize
        minRows={1}
        styles={MONO_INPUT}
        value={values[key]}
        error={errors[key]}
        onChange={(e) => {
          set({ [key]: e.currentTarget.value });
        }}
      />
      <Text size="xs" c="dimmed">
        {stored[key] === null ? empty : 'From Settings'}
      </Text>
    </Stack>
  );
  const signInNotNeeded = notNeeded('devLoginCommand');
  const teardownNotNeeded = notNeeded('copyTeardownCommand');
  const { setup, app, signIn } = file?.actions ?? {};
  // A copy profile's teardown is the copy's, and wins over the file's own.
  const teardown = profile?.teardown ?? file?.actions.teardown;
  // Under a copy profile the start command is the folder's alone, so one written only for copies runs nowhere.
  const startDescription =
    profile === null
      ? 'Brings your app up when nothing answers.'
      : isCopyOnlyCommand(app?.command ?? values.appStartCommand)
        ? 'Does not run: it is written for copies only, and the copy profile starts them.'
        : "For your folder only: brings your app up when nothing answers. Copies don't run it.";
  return (
    <SettingsCard
      title="App Commands"
      description="One command each to start your app, sign in and tear a copy down."
    >
      <Box px="md" py="sm">
        <WorkItOut projectId={project.id} />
      </Box>
      <Box px="md" py="sm">
        <AppPreviewHealthLine projectId={project.id} />
      </Box>
      {file === undefined ||
      file.problem === null ||
      commands.data?.health.step === AppPreviewStep.ProjectFile ? null : (
        <Text size="sm" c="red" px="md" py="sm">
          {`${PROJECT_FILE_NAME} isn't used, so these commands come from Settings. ${file.problem}`}
        </Text>
      )}
      {setup === undefined ? null : (
        <SettingRow
          label="Setup Command"
          description={`Runs before the app in each pass's copy. Not yet in a task's copy or Test in a Copy.${
            setup.holdAgent ? ' Its holdAgent is not followed yet: no agent waits for it.' : ''
          }`}
          searchTerms={[]}
          below={<LastRun intent="setup" run={runs?.setup ?? null} now={now} />}
        >
          <FromFile label="Setup Command" action={setup} />
        </SettingRow>
      )}
      <SettingRow
        label="App Start Command"
        description={startDescription}
        searchTerms={['Brings your app up when nothing answers']}
        help={profile === null ? START_HELP : FOLDER_START_HELP}
        below={
          <Stack gap="xs">
            <LastRun intent="start" run={runs?.start ?? null} now={now} />
            {profile === null ? null : (
              <Text size="xs" c="dimmed">
                {`Copies start through the copy profile in ${PROJECT_FILE_NAME}: Docker Compose, served by ${profile.compose.web.service}.`}
              </Text>
            )}
          </Stack>
        }
      >
        {app === undefined ? (
          command('App Start Command', 'appStartCommand', 'make up (optional)')
        ) : (
          <FromFile label="App Start Command" action={app} url={app.url} />
        )}
      </SettingRow>
      <SettingRow
        label="Copies Run Their Own App"
        description="Each copy starts its app, so its pictures come before it lands."
        help={profile === null ? SWITCH_HELP : PROFILE_SWITCH_HELP}
        below={
          onByFile ? <Text size="xs" c="dimmed">{`On because ${onBecause}.`}</Text> : undefined
        }
      >
        <Switch
          aria-label="Copies Run Their Own App"
          checked={onByFile || values.copiesRunApp}
          disabled={onByFile}
          onChange={(e) => {
            set({ copiesRunApp: e.currentTarget.checked });
          }}
        />
      </SettingRow>
      <SettingRow
        label="Dev Login Command"
        description="Prints an address that signs a browser in."
        help={SIGN_IN_HELP}
        below={
          signInNotNeeded ? undefined : (
            <Stack gap="xs">
              <LastRun intent="signIn" run={runs?.signIn ?? null} now={now} />
              {profile?.signIn === undefined ? null : (
                <Text size="xs" c="dimmed">
                  {`Copies sign in with the copy profile's ${profile.signIn.name}, inside ${profile.signIn.service}.`}
                </Text>
              )}
              <SignInCheck project={project} unsaved={unsaved} />
            </Stack>
          )
        }
      >
        {signIn === undefined ? (
          command(
            'Dev Login Command',
            'devLoginCommand',
            signInNotNeeded ? 'Not needed' : 'make dev-login (optional)',
            signInNotNeeded ? 'Setup opened your app without signing in.' : undefined,
          )
        ) : (
          <FromFile label="Dev Login Command" action={signIn} />
        )}
      </SettingRow>
      <SettingRow
        label="Copy Teardown Command"
        description="Runs when a copy is retired; it removes the copy's app and data."
        help={TEARDOWN_HELP}
        below={
          teardownNotNeeded ? undefined : (
            <LastRun intent="teardown" run={runs?.teardown ?? null} now={now} />
          )
        }
      >
        {teardown === undefined ? (
          command(
            'Copy Teardown Command',
            'copyTeardownCommand',
            teardownNotNeeded ? 'Not needed' : 'make copy-teardown (optional)',
            teardownNotNeeded ? 'Setup found nothing left behind by a copy.' : undefined,
          )
        ) : (
          <FromFile label="Copy Teardown Command" action={teardown} />
        )}
      </SettingRow>
      <SettingRow label="Test in a Copy" description="Runs all three in a throwaway copy." stacked>
        <TestInCopy project={project} unsaved={unsaved} />
      </SettingRow>
    </SettingsCard>
  );
}
