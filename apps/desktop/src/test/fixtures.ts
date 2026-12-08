import {
  BatchDto,
  BoardColumnDto,
  DaemonEvent,
  InboxItemDto,
  mintId,
  PickerCandidate,
  ProjectDto,
  ProjectViewDto,
  TaskDto,
  WorkstreamDto,
  WorkstreamStep,
} from '@10db/contracts';
import { DEFAULT_ACCOUNT } from './account-fixtures';

const AT = '2026-10-13T12:00:00.000Z';

/**
 * Schema-valid DTOs for UI tests; each is parsed, so a contract change breaks the fixture first.
 */
export function projectDto(overrides: Partial<ProjectDto> = {}): ProjectDto {
  return ProjectDto.parse({
    id: mintId('Project'),
    name: 'Demo',
    repoPath: '/tmp/demo',
    archivedAt: null,
    icon: null,
    gateCommand: 'true',
    changedCheckCommand: null,
    precheckCommand: null,
    generatedPaths: [],
    regenerateCommand: null,
    areas: [{ name: 'src', globs: ['src/**'] }],
    leftOutPages: [],
    hazards: [],
    maxLanes: 2,
    autoStart: false,
    autoStartPerDay: 10,
    answerFromRecords: false,
    harnesses: {},
    accountId: DEFAULT_ACCOUNT.id,
    movedFromAccountId: null,
    moveBackAt: null,
    moveBackAutomatic: false,
    fallbackAccountId: null,
    usageHandoffAt: 0.95,
    localCopies: false,
    copyTeardownCommand: null,
    copyAppCommand: null,
    copyDevLoginCommand: null,
    handoffPct: 40,
    nudgePct: 50,
    humanWaitMinutes: 10,
    defaultRigor: 'standard',
    budgetCeiling: null,
    flakeQuarantineAfter: null,
    autoCeilingUsd: 10,
    autoCeilingShare: 0.1,
    autoCeilingSessions: 20,
    delivery: 'local',
    baseBranch: 'main',
    landing: 'merge',
    landingBranch: null,
    prTitlePrefix: null,
    allowedCommands: [],
    sandboxLoopback: false,
    prPictures: false,
    sandboxDocker: false,
    sandboxDockerOptOut: false,
    claudeHarnessSettings: null,
    codexHarnessSettings: null,
    workspaceMode: 'shared',
    worktreeSeed: ['node_modules'],
    isolate: ['migrations', 'deps'],
    appUrl: null,
    devLoginCommand: null,
    previewCommand: null,
    appStartCommand: null,
    readySelector: null,
    migrateCommand: null,
    guestBuildCommand: null,
    guestStartCommand: null,
    guestTeardownCommand: null,
    guestLoginCommand: null,
    guestDocker: false,
    guestBrowserHosts: [],
    guestAdapter: {},
    screens: { viewports: [{ width: 1440, height: 900 }], themes: ['default'] },
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  });
}

export function projectViewDto(overrides: Partial<ProjectViewDto> = {}): ProjectViewDto {
  return ProjectViewDto.parse({ ...projectDto(), currentBatch: null, ...overrides });
}

export function batchDto(overrides: Partial<BatchDto> = {}): BatchDto {
  return BatchDto.parse({
    id: mintId('Batch'),
    projectId: mintId('Project'),
    title: 'Greetings',
    state: 'OPEN',
    branch: '10db/greetings-0a1b2c3d',
    baseBranch: 'main',
    autoMerge: true,
    baseSha: 'a'.repeat(40),
    repo: 'acme/widgets',
    prUrl: null,
    gateExitCode: null,
    gateLogPath: null,
    failure: null,
    worktreePath: null,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  });
}

export function boardColumnDto(overrides: Partial<BoardColumnDto> = {}): BoardColumnDto {
  return BoardColumnDto.parse({
    id: mintId('BoardColumn'),
    projectId: mintId('Project'),
    name: 'Icebox',
    position: 0,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  });
}

export function taskDto(overrides: Partial<TaskDto> = {}): TaskDto {
  return TaskDto.parse({
    id: mintId('Task'),
    projectId: mintId('Project'),
    title: 'Write the greeting',
    why: '',
    description: '',
    acceptanceCriteria: ['src/greeting/hello.txt exists'],
    areas: ['src'],
    rigor: null,
    effectiveRigor: 'standard',
    rigorSource: null,
    rigorReason: null,
    effectiveRigorSource: 'default',
    effectiveRigorReason: null,
    kindsOff: [],
    sizedByRules: true,
    kinds: [],
    effortPin: null,
    landing: { kind: 'base' },
    workspaceMode: 'shared',
    placementReason: null,
    status: 'open',
    boardOrder: 1,
    boardColumnId: null,
    dependsOn: [],
    boardStatus: 'ready',
    workstreamId: null,
    modelSetting: null,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  });
}

export function workstreamDto(overrides: Partial<WorkstreamDto> = {}): WorkstreamDto {
  return WorkstreamDto.parse({
    id: mintId('Workstream'),
    taskId: mintId('Task'),
    projectId: mintId('Project'),
    batchId: null,
    taskTitle: 'Write the greeting',
    state: 'RUNNING',
    nextAction: { kind: 'start' },
    attempt: 0,
    recoveryAttempts: 0,
    model: 'sonnet',
    effort: 'medium',
    steps: [],
    stepIndex: 0,
    currentSessionId: null,
    sessionCount: 1,
    contextPct: 42,
    pausedUntil: null,
    failureReason: null,
    lastActivityAt: AT,
    runNextAt: null,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  });
}

export function inboxItemDto(overrides: Partial<InboxItemDto> = {}): InboxItemDto {
  return InboxItemDto.parse({
    id: mintId('InboxItem'),
    projectId: mintId('Project'),
    kind: 'question',
    state: 'OPEN',
    title: 'Which greeting?',
    body: 'Greeting',
    options: [
      { label: 'Hello', description: '' },
      { label: 'Howdy', description: '' },
    ],
    recommendation: null,
    category: 'other',
    urgency: 'normal',
    assignee: 'me',
    detail: null,
    answer: null,
    targets: [],
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  });
}

export function daemonEvent(overrides: Partial<DaemonEvent> = {}): DaemonEvent {
  return DaemonEvent.parse({
    seq: 1,
    type: 'project.created',
    entityType: 'project',
    entityId: mintId('Project'),
    data: {},
    at: AT,
    ...overrides,
  });
}

export function stepDto(overrides: Partial<WorkstreamStep> = {}): WorkstreamStep {
  return WorkstreamStep.parse({
    role: 'implement',
    personaId: null,
    personaName: 'Implementer',
    tools: 'edit',
    profileId: null,
    model: 'sonnet',
    effort: 'high',
    need: 40,
    reason: 'cheapest profile at or above 40 intelligence',
    overBudget: false,
    pinned: false,
    status: 'pending',
    attempts: 0,
    startedAt: null,
    sessionFloor: 0,
    result: null,
    earlier: [],
    sentBack: 0,
    setting: null,
    ...overrides,
  });
}

/** A picker candidate for `task`: proposed, claiming its areas, on the standard flow. */
export function candidate(
  task: TaskDto,
  overrides: Partial<PickerCandidate> = {},
): PickerCandidate {
  return PickerCandidate.parse({
    task,
    proposed: true,
    resumed: false,
    unblocks: 0,
    claims: task.areas.map((name) => ({ kind: 'area', name })),
    conflict: null,
    plan: {
      rigor: 'standard',
      steps: [
        stepDto(),
        stepDto({
          role: 'review',
          personaName: 'Reviewer',
          tools: 'read_only',
        }),
      ],
      overBudget: [],
    },
    planError: null,
    ...overrides,
  });
}
