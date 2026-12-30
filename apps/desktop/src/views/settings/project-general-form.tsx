import {
  Delivery,
  ProjectLanding,
  TaskStatus,
  WorkspaceMode,
  type ProjectDto,
} from '@10db/contracts';
import {
  Badge,
  Group,
  NumberInput,
  Radio,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  TagsInput,
  TextInput,
} from '@mantine/core';
import { useTasks } from '../../daemon/queries';
import type { GuideOpener } from '../../shell/page-guide';
import { FIELD_HOMES } from './general-field-homes';
import { useFocusTarget } from './focus-target';
import { shownWorkspaceMode } from './general-values';
import { autoStartLeaves, FolderTasksRow, MoveOpenTasksRow } from './move-open-tasks-row';
import { asNumber, MONO_INPUT, useProjectFields } from './project-fields-state';
import { NotesFolderSetting } from './notes-folder-setting';
import { ProjectArchiveCard } from './project-archive-card';
import { ProjectIconRow } from './project-icon-row';
import { ProjectLandingLine } from './project-landing-line';
import { BranchSelect } from './branch-select';
import { HiddenFieldAlert } from './hidden-field-alert';
import { SettingRow, SettingsCard } from './setting-row';
import { whereTasksWorkText } from './where-tasks-work-text';
import { SettingsLink } from './settings-link';

const landingChoice = (value: string): ProjectLanding =>
  value === ProjectLanding.Hold
    ? ProjectLanding.Hold
    : value === ProjectLanding.Branch
      ? ProjectLanding.Branch
      : ProjectLanding.Merge;

/** The project's name, checks, delivery and how many tasks run at once: saved as one patch of what changed. */
export function ProjectGeneralForm({
  project,
  guide,
}: {
  readonly project: ProjectDto;
  /** Opens the page's guide from the Where Tasks Work row. */
  readonly guide: GuideOpener;
}) {
  const fields = useProjectFields(project, [
    'name',
    'gateCommand',
    'changedCheckCommand',
    'precheckCommand',
    'generatedPaths',
    'regenerateCommand',
    'flakeQuarantineAfter',
    'maxLanes',
    'autoStart',
    'autoStartPerDay',
    'answerFromRecords',
    'handoffPct',
    'nudgePct',
    'humanWaitMinutes',
    'delivery',
    'baseBranch',
    'landing',
    'landingBranch',
    'prTitlePrefix',
    'workspaceMode',
    'worktreeSeed',
    'isolate',
    'localCopies',
  ]);
  const { values, errors, set } = fields;
  const { ref: gateRef } = useFocusTarget<HTMLDivElement>('gate-command');
  const pullRequests = values.delivery === Delivery.PullRequest;
  // checkGeneral checks the pull-request fields whatever the delivery, so one with an error stays shown.
  const showPrFields =
    pullRequests || errors.baseBranch !== undefined || errors.prTitlePrefix !== undefined;

  const workspaceMode = shownWorkspaceMode(values);
  const showCopyBase = !pullRequests && workspaceMode === WorkspaceMode.Worktree;
  // Under Commit Directly a copy lands only after the gate runs, so copies need one.
  const needsGate = !pullRequests && values.gateCommand.trim() === '';
  const whereText = whereTasksWorkText(values.delivery, workspaceMode);
  const tasks = useTasks(project.id);
  const folderCount = project.autoStart
    ? (tasks.data ?? []).filter(
        (t) => t.status === TaskStatus.Open && t.workspaceMode === WorkspaceMode.Shared,
      ).length
    : 0;
  // Move goes to the saved default, so it sits beside Auto-start only while that is Separate Copies.
  const savedCopies = project.workspaceMode === WorkspaceMode.Worktree;
  const moveBesideAutoStart = folderCount > 0 && savedCopies;

  return (
    <Stack gap="xl">
      <SettingsCard title="Project">
        <SettingRow label="Name">
          <TextInput
            aria-label="Name"
            value={values.name}
            error={errors.name}
            onChange={(e) => {
              set({ name: e.currentTarget.value });
            }}
          />
        </SettingRow>
        <ProjectIconRow project={project} />
        <NotesFolderSetting project={project} />
      </SettingsCard>

      <SettingsCard title="Checks">
        <SettingRow
          label="Gate Command"
          description={
            values.gateCommand.trim() === ''
              ? 'No automatic check: each finished task waits for you.'
              : 'Checks the work. A task is done only when it passes.'
          }
        >
          <div ref={gateRef}>
            <TextInput
              aria-label="Gate Command"
              styles={MONO_INPUT}
              value={values.gateCommand}
              error={errors.gateCommand}
              onChange={(e) => {
                set({ gateCommand: e.currentTarget.value });
              }}
            />
          </div>
        </SettingRow>
        <SettingRow
          label="Check After Each Step"
          description="Runs after each step in place of the gate."
          help="Runs after each step instead of the gate command; the gate command still runs before the push."
        >
          <TextInput
            aria-label="Check After Each Step"
            placeholder="Optional"
            styles={MONO_INPUT}
            value={values.changedCheckCommand}
            error={errors.changedCheckCommand}
            onChange={(e) => {
              set({ changedCheckCommand: e.currentTarget.value });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Pre-Check Command"
          description="Stands in for the gate when GitHub has required checks."
          help="Runs on the Mac in place of the gate when the pull request's base branch has required checks on GitHub. Leave it empty to keep running the gate."
        >
          <TextInput
            aria-label="Pre-Check Command"
            styles={MONO_INPUT}
            value={values.precheckCommand}
            error={errors.precheckCommand}
            onChange={(e) => {
              set({ precheckCommand: e.currentTarget.value });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Generated Paths"
          description="Files and folders a command makes. A merge takes the base's copy of them."
          help="Files, or folders ending in /, that a command makes, such as schema.json or src/api/generated/. When a base merge conflicts in one, 10db takes the base's version and sends the other conflicts to the merge step; the Regenerate Command then rebuilds them."
        >
          <TagsInput
            aria-label="Generated Paths"
            styles={MONO_INPUT}
            value={[...values.generatedPaths]}
            error={errors.generatedPaths}
            onChange={(generatedPaths) => {
              set({ generatedPaths });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Regenerate Command"
          description="Rebuilds the generated paths after the merge step."
          help="Runs after the merge step has resolved the other files, in the gate's sandbox and in the batch's folder. What it changes inside the Generated Paths is committed; anything it writes elsewhere is left out."
        >
          <TextInput
            aria-label="Regenerate Command"
            styles={MONO_INPUT}
            value={values.regenerateCommand}
            error={errors.regenerateCommand}
            onChange={(e) => {
              set({ regenerateCommand: e.currentTarget.value });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Quarantine Flaky Tests After"
          description="10db's own checks, not GitHub's, ignore a Vitest file that flaked in this many tasks, until its fix task closes."
        >
          <NumberInput
            aria-label="Quarantine Flaky Tests After"
            placeholder="Off"
            min={2}
            max={20}
            allowDecimal={false}
            clampBehavior="none"
            value={values.flakeQuarantineAfter}
            error={errors.flakeQuarantineAfter}
            onChange={(v) => {
              set({ flakeQuarantineAfter: asNumber(v) });
            }}
          />
        </SettingRow>
      </SettingsCard>

      <SettingsCard title="When Work Is Finished">
        <SettingRow
          label="Delivery"
          description={
            pullRequests
              ? 'Work goes to GitHub as a pull request for you to review.'
              : 'Work is committed straight to the branch checked out in this folder.'
          }
        >
          <SegmentedControl
            aria-label="Delivery"
            fullWidth
            value={values.delivery}
            data={[
              { value: Delivery.PullRequest, label: 'Pull Request' },
              { value: Delivery.Local, label: 'Commit Directly' },
            ]}
            onChange={(value) => {
              set({
                delivery: value === Delivery.PullRequest ? Delivery.PullRequest : Delivery.Local,
              });
            }}
          />
        </SettingRow>
        {showPrFields || showCopyBase ? (
          <SettingRow
            label="Base Branch"
            description={
              showPrFields
                ? 'Pull requests start from and merge into this branch.'
                : 'Copies are cut from this branch and land on it.'
            }
          >
            <BranchSelect
              projectId={project.id}
              label="Base Branch"
              value={values.baseBranch}
              error={errors.baseBranch}
              onChange={(baseBranch) => {
                set({ baseBranch });
              }}
            />
          </SettingRow>
        ) : null}
        {pullRequests ? (
          <SettingRow
            label="When Checks Pass"
            description={
              values.landing === ProjectLanding.Hold
                ? 'Pull requests wait for you to merge them.'
                : 'GitHub merges each pull request once its checks pass.'
            }
            help={
              values.landing === ProjectLanding.Hold
                ? 'A task can choose to merge.'
                : `GitHub merges each pull request into ${(values.landing === ProjectLanding.Branch ? values.landingBranch.trim() : values.baseBranch.trim()) || 'the base branch'} by itself once its required checks pass. A task can choose another branch, or hold.`
            }
            below={
              // How the saved base lands pull requests matters only when GitHub merges into it.
              values.landing === ProjectLanding.Merge &&
              values.baseBranch === project.baseBranch ? (
                <ProjectLandingLine
                  projectId={project.id}
                  protection={project.landingProtection}
                  base={project.baseBranch}
                />
              ) : undefined
            }
          >
            <Select
              aria-label="When Checks Pass"
              allowDeselect={false}
              checkIconPosition="right"
              value={values.landing}
              data={[
                {
                  value: ProjectLanding.Merge,
                  label: `Merge Into ${values.baseBranch.trim() || 'the base branch'}`,
                },
                { value: ProjectLanding.Branch, label: 'Merge Into a Branch' },
                { value: ProjectLanding.Hold, label: 'Hold for My Review' },
              ]}
              onChange={(value) => {
                if (value !== null) set({ landing: landingChoice(value) });
              }}
            />
          </SettingRow>
        ) : null}
        {pullRequests && values.landing === ProjectLanding.Branch ? (
          <SettingRow
            label="New Tasks Land In"
            description="A branch on origin where new tasks land."
            help="A branch on origin, such as an integration branch. Each new task starts out landing there; a task can choose another place."
          >
            <BranchSelect
              projectId={project.id}
              label="New Tasks Land In"
              value={values.landingBranch}
              error={errors.landingBranch}
              onChange={(landingBranch) => {
                set({ landingBranch });
              }}
            />
          </SettingRow>
        ) : null}
        {showPrFields ? (
          <SettingRow
            label="Pull Request Title"
            description="Starts every title, such as feat(desktop)."
            help="Left empty, 10db writes <type>(<scope>): <subject> from the batch's tasks and the paths it changed."
          >
            <TextInput
              aria-label="Pull Request Title"
              placeholder="feat(app) (optional)"
              styles={MONO_INPUT}
              value={values.prTitlePrefix}
              error={errors.prTitlePrefix}
              onChange={(e) => {
                set({ prTitlePrefix: e.currentTarget.value });
              }}
            />
          </SettingRow>
        ) : null}
      </SettingsCard>

      <SettingsCard title="Running Tasks">
        <SettingRow
          label="Most Tasks at Once"
          description="10db runs fewer when tasks change the same areas or a usage limit is near."
        >
          <NumberInput
            aria-label="Most Tasks at Once"
            min={1}
            max={16}
            value={values.maxLanes}
            error={errors.maxLanes}
            onChange={(v) => {
              set({ maxLanes: asNumber(v) });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Auto-start"
          description="Starts the top Ready task when a lane is free and nothing is queued."
          help="Takes tasks in Board order, risky kinds included. It passes over Icebox, Backlog, a task set to Your folder, a task that has run before and one it can't start yet. Turning it off stops new starts and leaves running tasks alone."
        >
          <Switch
            aria-label="Auto-start"
            checked={values.autoStart}
            onChange={(e) => {
              set({ autoStart: e.currentTarget.checked });
            }}
          />
        </SettingRow>
        <SettingRow label="Tasks a Day" description="The most tasks Auto-start starts in one day.">
          <NumberInput
            aria-label="Tasks a Day"
            min={1}
            allowDecimal={false}
            value={values.autoStartPerDay}
            error={errors.autoStartPerDay}
            onChange={(v) => {
              set({ autoStartPerDay: asNumber(v) });
            }}
          />
        </SettingRow>
        {moveBesideAutoStart ? (
          <MoveOpenTasksRow project={project} dirty={fields.dirty} folderCount={folderCount} />
        ) : folderCount > 0 ? (
          <FolderTasksRow
            description={`${autoStartLeaves(folderCount)} Set Where Tasks Work to Separate Copies to move them.`}
          />
        ) : null}
        <SettingRow
          label="Answer From Records"
          description="Answers a run's question with your earlier answer to the same one."
          help="Only an exact repeat: the same words, topic and choices as a product, business, design or engineering question you answered. It always asks on a task of the Security, Auth, Migration or Dependency kind, or one that holds or names what implies one of them (the migrations and deps hazards, unless you changed that), when the choice can't be undone, and when it would file a task first. It also asks when the question's words point to security, sign-in, permissions, stored data or dependencies, though words can miss a phrasing. The card lands in Inbox, under Resolved, where you can withdraw the answer."
        >
          <Switch
            aria-label="Answer From Records"
            checked={values.answerFromRecords}
            onChange={(e) => {
              set({ answerFromRecords: e.currentTarget.checked });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Where Tasks Work"
          description={
            needsGate ? (
              <>
                Needs a gate command:{' '}
                <SettingsLink
                  section={FIELD_HOMES.gateCommand.section}
                  focus="gate-command"
                  inherit
                >
                  set one
                </SettingsLink>
              </>
            ) : (
              whereText.description
            )
          }
          help={whereText.help}
          guide={guide}
          helpWidth={460}
          searchTerms={['Separate Copies', 'Your Folder', 'Default for New Tasks']}
        >
          <Radio.Group
            aria-label="Where Tasks Work"
            value={workspaceMode}
            onChange={(value) => {
              if (value !== WorkspaceMode.Worktree) set({ workspaceMode: WorkspaceMode.Shared });
              else
                set(
                  pullRequests
                    ? { workspaceMode: WorkspaceMode.Worktree }
                    : { workspaceMode: WorkspaceMode.Worktree, localCopies: true },
                );
            }}
          >
            <Stack gap="xs">
              <Radio
                value={WorkspaceMode.Worktree}
                label="Separate Copies"
                description="Several at once, each on its own branch."
                disabled={needsGate}
              />
              <Radio
                value={WorkspaceMode.Shared}
                label={
                  <Group gap="xs" wrap="nowrap">
                    Your Folder
                    <Badge size="sm" variant="light" color="orange">
                      Experimental
                    </Badge>
                  </Group>
                }
                description="One at a time, in your checkout."
              />
            </Stack>
          </Radio.Group>
        </SettingRow>
        {moveBesideAutoStart ? null : <MoveOpenTasksRow project={project} dirty={fields.dirty} />}
        {pullRequests || values.localCopies ? (
          <SettingRow
            label="Separate Copy for These Areas"
            description="Area and hazard names that get their own copy."
            help="Area and hazard names, such as migrations or deps. A new task that names one is proposed a separate copy, and its card says why. Changing the list moves no task that already exists."
          >
            <TagsInput
              aria-label="Separate Copy for These Areas"
              value={[...values.isolate]}
              error={errors.isolate}
              onChange={(isolate) => {
                set({ isolate });
              }}
            />
          </SettingRow>
        ) : null}
        {pullRequests ? (
          <SettingRow
            label="Copy Into Each Task's Copy"
            description="Ignored folders, such as node_modules, copied from this checkout."
          >
            <TagsInput
              aria-label="Copy Into Each Task's Copy"
              value={[...values.worktreeSeed]}
              error={errors.worktreeSeed}
              onChange={(worktreeSeed) => {
                set({ worktreeSeed });
              }}
            />
          </SettingRow>
        ) : null}
        <SettingRow
          label="Fresh Session"
          description="When a session's memory is this full, it writes a handoff note and a fresh one carries on. At 30% with Firm Reminder at 40%, lanes with a 1M-token memory instead hand off at their next clean commit after 300k, and by 400k."
        >
          <NumberInput
            aria-label="Fresh Session"
            suffix="%"
            min={5}
            max={95}
            value={values.handoffPct}
            error={errors.handoffPct}
            onChange={(v) => {
              set({ handoffPct: asNumber(v) });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Firm Reminder"
          description="If a session hasn't handed off by this much memory, it is told again, firmly."
        >
          <NumberInput
            aria-label="Firm Reminder"
            suffix="%"
            min={6}
            max={98}
            value={values.nudgePct}
            error={errors.nudgePct}
            onChange={(v) => {
              set({ nudgePct: asNumber(v) });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Wait for Your Answer"
          description="After this long, a waiting task pauses and frees its place; it resumes when you answer."
        >
          <NumberInput
            aria-label="Wait for Your Answer"
            suffix=" min"
            min={1}
            max={240}
            value={values.humanWaitMinutes}
            error={errors.humanWaitMinutes}
            onChange={(v) => {
              set({ humanWaitMinutes: asNumber(v) });
            }}
          />
        </SettingRow>
      </SettingsCard>

      <ProjectArchiveCard project={project} />

      <HiddenFieldAlert fields={fields} />
    </Stack>
  );
}
