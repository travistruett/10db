import {
  COPY_ID_VARIABLE,
  COPY_NAME_VARIABLE,
  PLACE_VARIABLE,
  Place,
  PROJECT_FILE_NAME,
  Rigor,
  type OnboardingFailure,
  type ProjectDto,
  type ProjectFileActions,
  type TaskInput,
} from '@10db/contracts';
import { projectScopedHazards } from '../copy-setup';
import { draftFileText } from './branch';
import { CANNOT_WORK_OUT_TOOL, PROVE_APP_TOOL } from './repair-tools';

// The repair session's task: its description is the session's brief. The task is 10db's own errand on the
// onboarding branch and is never listed on the Board.

/** How long a session may work, counted only while its lane runs (`setup-clock.ts`). */
export const REPAIR_BUDGET_MS = 30 * 60_000;

/** The branch a repair works on, in the project's own repository. */
export const REPAIR_BRANCH = '10db/work-out-app';

/** Every area of the project: the lane edits any file of its own copy, which no other lane shares. */
function repairAreas(project: Pick<ProjectDto, 'areas'>): string[] | null {
  const names = project.areas.map((area) => area.name);
  return names.length === 0 ? null : names;
}

/** The names of the project-scoped hazards that list commands: the ones the guard asks about when unclaimed. */
function repairHazardNames(project: Pick<ProjectDto, 'hazards'>): string[] {
  return projectScopedHazards(project.hazards)
    .filter((h) => h.commands.length > 0)
    .map((h) => h.name);
}

/** Why the project has no area a session could work in; null when it has one. */
export function noRepairArea(project: Pick<ProjectDto, 'areas' | 'name'>): string | null {
  return project.areas.length > 0
    ? null
    : `${project.name} has no area for a setup session to work in`;
}

export interface RepairBrief {
  readonly project: Pick<ProjectDto, 'name' | 'areas' | 'hazards' | 'devLoginCommand'>;
  readonly failure: OnboardingFailure;
  readonly draft: ProjectFileActions;
}

/** The repair task for a failed proof; null when the project has no area for it to name. */
export function repairTask(brief: RepairBrief): TaskInput | null {
  const { project, failure, draft } = brief;
  const areas = repairAreas(project);
  if (areas === null) return null;
  const paragraphs = [
    `10db tried to work out how to run ${project.name}'s app in a throwaway copy and the proof failed at the "${failure.step}" step: ${failure.sentence}`,
    failure.tail === '' ? '' : `What it printed (masked):\n${failure.tail}`,
    `The draft ${PROJECT_FILE_NAME} 10db proved is committed on this branch (${REPAIR_BRANCH}):\n${draftFileText(draft)}`,
    `Fix it. Edit ${PROJECT_FILE_NAME} and any other project file freely on this branch, and commit your work: 10db proves only commits. Never touch live data, and never run a command against the builder's own running stack.`,
    `Sign-in: use the project's own dev login or fictional-user command when there is one${project.devLoginCommand === null ? '' : ` (it has one: ${project.devLoginCommand})`}. When there is none, write one: a command that signs a fictional test user in at $TENDB_APP_URL and prints that address as its last line, and name it as the "signIn" action of ${PROJECT_FILE_NAME}. Never drive a real login page and never use a real account.`,
    `Every copy runs the app on its own port ($PORT, with ${COPY_ID_VARIABLE} set to the copy's id and ${COPY_NAME_VARIABLE} to its readable name; ${PLACE_VARIABLE}=${Place.Copy} says the command runs in a copy). A compose file that fixes its own name takes over the builder's stack, so give the copy its own with \`-p "$${COPY_NAME_VARIABLE}"\` from a copy variable, or an override file.`,
    `This session has no Docker: a docker call is refused. Prove only with ${PROVE_APP_TOOL}, which starts the app in a fresh copy 10db cuts, signs in, takes a picture of the first page, tears the copy down and tells you how it went. Run no \`make up\` or \`docker compose up\` yourself. ${PROVE_APP_TOOL} proves the commit your branch is at now: commit first, and call it again after each change. It may take minutes; if it answers that it is still proving, call it again to wait.`,
    `Copies read \`.worktreeinclude\` and the compose files as they are on the base branch, so an edit to either takes effect in copies only once it is merged. If such an edit mattered, say so in ${CANNOT_WORK_OUT_TOOL}.`,
    `You have ${String(REPAIR_BUDGET_MS / 60_000)} minutes. When ${PROVE_APP_TOOL} passes, your session ends and nothing more is needed. If no way works, call ${CANNOT_WORK_OUT_TOOL} with a headline (what stopped you, at most 12 words), optionally one question for the builder to decide, and what you found, in plain sentences with no commands.`,
    `A refused network host is 10db's to handle, not yours: when ${PROVE_APP_TOOL} fails because a host was refused, call it again and 10db allows public downloads itself. Never ask the builder for hosts and never list them.`,
    `You work on the branch ${REPAIR_BRANCH}, in a copy: the builder's own folder is not touched, and your commits reach the builder only through the checklist's Commit.`,
  ];
  return {
    title: `10db works out ${project.name}'s app`,
    description: paragraphs.filter((p) => p !== '').join('\n\n'),
    acceptanceCriteria: [
      `${PROVE_APP_TOOL} passed, or ${CANNOT_WORK_OUT_TOOL} was called with plain words`,
    ],
    // The run starts holding the project-scoped hazards that name commands, so the guard lets it run them.
    areas: [...areas, ...repairHazardNames(project)],
    rigor: Rigor.Light,
  };
}

/**
 * The Board task Open as a Task makes of a failed run: the same account of the failure, with the draft and the
 * masked log, for a person or a lane that has the whole checkout. It names no tool of the hidden session.
 */
export function openedTask(brief: RepairBrief): TaskInput {
  const { project, failure, draft } = brief;
  const paragraphs = [
    `10db tried to work out how to run ${project.name}'s app in a throwaway copy and the proof failed at the "${failure.step}" step: ${failure.sentence}`,
    failure.tail === '' ? '' : `What it printed (masked):\n${failure.tail}`,
    `The draft ${PROJECT_FILE_NAME} 10db proved:\n${draftFileText(draft)}`,
    `Make the app start in a copy on its own port ($PORT, with ${COPY_ID_VARIABLE} and ${COPY_NAME_VARIABLE} set), sign a fictional test user in, and serve its first page; then commit ${PROJECT_FILE_NAME} naming how. Use the project's own dev login or fictional-user command, and write one if there is none. Never drive a real login page.`,
  ];
  return {
    title: `Work out ${project.name}'s app`,
    description: paragraphs.filter((p) => p !== '').join('\n\n'),
    acceptanceCriteria: [`${PROJECT_FILE_NAME} starts the app in a copy and signs in`],
    areas: project.areas.map((area) => area.name),
  };
}
