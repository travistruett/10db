import {
  AreaRole,
  CANNOT_SET_UP_COPY_TOOL,
  COPY_ID_VARIABLE,
  COPY_NAME_VARIABLE,
  PLACE_VARIABLE,
  Place,
  copyStartCommand,
  PROJECT_COMMAND_MAX_CHARS,
  Rigor,
  SAVE_COPY_SETUP_TOOL,
  unfoldCommand,
  type ProjectDto,
  type TaskInput,
} from '@10db/contracts';
import { COPY_RUN_FOLDER_PREFIX } from '../git';
import { projectScopedHazards } from './lane-hazards';

// The setup session's task (spec §5.3): its description is the session's brief. The task is 10db's own
// errand in one pass's copy and is never listed on the Board.

/** How long a session may work. */
export const SETUP_BUDGET_MS = 20 * 60_000;

/** The area the setup task names: the catch-all, else the first that is no page, else the first; null with none. */
function setupArea(project: Pick<ProjectDto, 'areas'>): string | null {
  const area =
    project.areas.find((a) => a.catchAll === true) ??
    project.areas.find((a) => a.role !== AreaRole.Page) ??
    project.areas[0];
  return area?.name ?? null;
}

/** The names of the project-scoped hazards that list commands: the ones the guard asks about when unclaimed. */
function setupHazardNames(project: Pick<ProjectDto, 'hazards'>): string[] {
  return projectScopedHazards(project.hazards)
    .filter((h) => h.commands.length > 0)
    .map((h) => h.name);
}

/** Where the builder's own stack answers, as a sentence part that ends the clause it sits in. */
function stackAddress(appUrl: ProjectDto['appUrl']): string {
  return appUrl === null
    ? "which the project hasn't given an address for (it is usually on localhost, behind the port its compose file or README names)."
    : `which answers at ${appUrl} (the project's App Address).`;
}

/**
 * Whether copies already start and tear down their own app and the dev login has nothing of its own for a
 * copy: the setup is then only about the sign-in, and the saved app and teardown are handed back as they are.
 */
export function isSignInOnly(
  project: Pick<
    ProjectDto,
    'appStartCommand' | 'copiesRunApp' | 'copyTeardownCommand' | 'devLoginCommand'
  >,
): boolean {
  return (
    copyStartCommand(project) !== null &&
    project.copyTeardownCommand !== null &&
    project.devLoginCommand !== null &&
    unfoldCommand(project.devLoginCommand) === null
  );
}

/** What the brief is built from. */
export interface CopySetupBrief {
  /** The failure that sent the pass to setup was the dev login not signing in, not the app starting. */
  readonly signInFailure?: boolean;
  readonly project: Pick<
    ProjectDto,
    | 'name'
    | 'areas'
    | 'hazards'
    | 'copyTeardownCommand'
    | 'appUrl'
    | 'appStartCommand'
    | 'copiesRunApp'
    | 'devLoginCommand'
  >;
  /** The port 10db picked for this pass's app; the session's commands read it as `$PORT`. */
  readonly port: number;
  /** The app's last failure, when a saved command or a first try failed before the session. */
  readonly failure: { readonly problem: string; readonly tail: string } | null;
}

/** The setup task for a pass's copy; null when the project has no area for it to name. */
export function copySetupTask(brief: CopySetupBrief): TaskInput | null {
  const area = setupArea(brief.project);
  if (area === null) return null;
  const { project, port, failure } = brief;
  const paragraphs = [
    `${project.name}'s app needs more than its web server to show its pages. This folder is a copy of the project cut for one pass of work. Work out how to start the app in a copy like this one, on its own port, and hand the commands over.`,
    `Read what the repository says about running itself: its compose files, the Makefile, the dev, migrate and seed scripts in package.json, AGENTS.md and .env.example.`,
    `Your commands run with PORT=${String(port)} and TENDB_APP_URL=http://127.0.0.1:${String(port)} set, with ${COPY_ID_VARIABLE} set to this copy's id and ${COPY_NAME_VARIABLE} to its readable name. ${PLACE_VARIABLE}=${Place.Copy} says the command runs in a copy: branch on it, not on whether ${COPY_ID_VARIABLE} is set; ${COPY_ID_VARIABLE} is the copy's id, for names. A command you save names $PORT and the copy's variables, never a number or a fixed name. Use $${COPY_NAME_VARIABLE} for what a person sees (a compose project, a database, a volume; where a database name takes no dashes, write them as underscores) and $${COPY_ID_VARIABLE} where a fixed 12-character hex token is needed.`,
    [
      'Try, in this order, and stop at the first that works:',
      `1. The web package in this copy against the builder's own running stack, ${stackAddress(project.appUrl)} Point the frontend at it by its own environment variable names when it reads its backend from env; when it calls its own origin for API paths (such as /api), run the web server on $PORT behind a small proxy that sends those paths to the builder's address and everything else to the web server. This needs no Docker: it only sends requests to an address, so don't list or start containers for it. No data is made.`,
      `2. A database of this copy's own on the builder's running database server, when the repository has targets that read ${COPY_NAME_VARIABLE} or ${COPY_ID_VARIABLE} (in its Makefile or scripts).`,
      `3. A stack of this copy's own, only under its own compose project name (\`-p "$${COPY_NAME_VARIABLE}"\`), with no fixed host port, no container_name and no volume shared with the builder's stack.`,
    ].join('\n'),
    `The app command must start the app if it is not running, serve it on $PORT, return once it is up, and print its address as its last line: the origin alone, http://127.0.0.1:$PORT, with no path. It must be safe to run again. The teardown command must remove everything the app command made for this copy (containers, databases, volumes) and be safe to run twice.${project.copyTeardownCommand === null ? '' : " The builder already set a teardown command for this project; use it and don't replace it."}`,
    `Your commands run in a sandbox: one call cannot signal a process an earlier call started. So have the app command start its server in the background (trap '' HUP; ... &, in the command's own process group, never setsid or nohup), with a watchdog that exits when a file in ${COPY_RUN_FOLDER_PREFIX}$TENDB_COPY_ID at the copy's root is gone, and have the teardown remove that folder. Keep every file the commands make for their own use in that folder.`,
    'The saved commands run from a freshly cut copy of the project, not from this folder as you leave it. So they must make whatever they need themselves: a file you write by hand here is gone before they run. Do not commit anything; 10db puts this copy back to its start when you finish.',
    `Run the app command until the app answers, then its teardown, then the app command once more, and hand over what worked. You have ${String(SETUP_BUDGET_MS / 60_000)} minutes.`,
    `Call ${SAVE_COPY_SETUP_TOOL} with appCommand and teardownCommand, and copyDevLoginCommand when you wrote one. Each is at most ${String(PROJECT_COMMAND_MAX_CHARS)} characters, so keep any proxy or script inside it short. Each must be exactly a command you ran that exited 0, run from the copy's root (not from a folder you moved into), the app command run after the teardown's latest run. If no way works, call ${CANNOT_SET_UP_COPY_TOOL} with what you tried and what stopped you, in plain sentences with no commands.`,
  ];
  const signInOnly = brief.signInFailure === true && isSignInOnly(project);
  const saved = copyStartCommand(project);
  if (saved !== null) {
    if (signInOnly)
      paragraphs.push(
        `10db already saved an app command and a teardown for ${project.name}'s copies, and the only thing missing is a sign-in that works in a copy. Don't repeat the app, teardown, app sequence: start the saved app once if your login needs it, write and run the copy dev login below, then hand over the saved commands unchanged as appCommand and teardownCommand and your login as copyDevLoginCommand. 10db starts the app itself and checks the sign-in before it saves anything. The saved app command:\n${saved}\nThe saved teardown:\n${project.copyTeardownCommand ?? ''}`,
      );
    // Read before anything else: the saved command is the first thing to try, whatever the failure was.
    else
      paragraphs.splice(
        1,
        0,
        `10db already saved an app command for ${project.name}'s copies. Before anything below, run it exactly as it is and let it take the time it needs: it may build a database, which takes minutes. A tool call has its own time limit (a shell tool may stop a call after two minutes by default): give the call the longest timeout the tool allows, so the exact command is the call that exits 0, and if it still stops, run it in the background with its output going to a log file under ${COPY_RUN_FOLDER_PREFIX}$TENDB_COPY_ID and read that log until the app answers or the command exits. Never judge the command failed because your own tool call timed out. If it brings the app up, keep it and its teardown unchanged: run the teardown and it again as below, and hand them over as they are. Change it only for a failure it shows, and say what you changed and why in your last message.\n${saved}`,
      );
  }
  if (project.devLoginCommand !== null) {
    paragraphs.push(
      [
        `${project.name} has a dev login, the command that signs 10db's picture browser in. In a copy, 10db runs it from the copy's root with TENDB_APP_URL, ${PLACE_VARIABLE}, ${COPY_ID_VARIABLE} and ${COPY_NAME_VARIABLE} set, as your commands are, and opens the address it prints:`,
        project.devLoginCommand,
        `In a copy it must sign in to this copy's own app: its last line an address on $TENDB_APP_URL, with a session the copy's backend knows, made in the copy's own database when the copy has one. Run it and check both, for example by opening its address with curl and a cookie jar and then loading a page with that jar. If it doesn't, write a copy dev login that does: the same account and the same steps, pointed at this copy's own app and data. 10db runs yours only in copies and keeps what the project's dev login does in the builder's folder. Run it with exit 0 and hand it over as copyDevLoginCommand; 10db signs a browser in with it at the copy before saving it.`,
      ].join('\n'),
    );
  }
  if (failure !== null)
    paragraphs.push(
      `The last try to start the app failed: ${failure.problem}${failure.tail === '' ? '' : `\nWhat it printed (masked):\n${failure.tail}`}`,
    );
  return {
    title: `10db starts ${project.name}'s app in a copy`,
    description: paragraphs.join('\n\n'),
    acceptanceCriteria: [
      `${SAVE_COPY_SETUP_TOOL} was called with commands that ran and exited 0, or ${CANNOT_SET_UP_COPY_TOOL} was called with plain words`,
    ],
    // The run starts holding the project-scoped hazards that name commands, so the guard lets its start
    // script run those commands instead of refusing them as unread; a busy one shows as a wait.
    areas: [area, ...setupHazardNames(project)],
    rigor: Rigor.Light,
  };
}
