import {
  COMPOSE_PROJECT_VARIABLE,
  COPY_ID_VARIABLE,
  COPY_NAME_VARIABLE,
  type CopyId,
  type CopyName,
  composeProjectFor,
  LimitName,
  SkipKind,
  TrustPolicy,
  TrustSurface,
  type ProjectDto,
  type TrustSwitches,
} from '@10db/contracts';
import { coordinationLines } from './coordination';
import type { ComposeServices } from '../folders';
import { LIMIT_ORDER, LIMITS } from './limits';
import { quotedValue } from './quoted-value';
import { approvedLine, type ApprovedAction } from './skip';

export interface TrustPolicyInput {
  readonly surface: TrustSurface;
  readonly projectName: string;
  readonly checkout: string;
  readonly gateCommand: string | null;
  readonly liveSystems: readonly string[];
  readonly switches: TrustSwitches;
  /** The calls the builder approved by Run these now for this session's task; none when absent. */
  readonly approved?: readonly ApprovedAction[];
  /** The project's grants as lines (`projectGrantLines`), read as the session starts. */
  readonly grants: readonly string[];
  /** What the builder wrote on this run when they retried it or sent it back (`builderNotesOf`); none when absent. */
  readonly builderNotes?: readonly string[];
  /** The names of the builder's own MCP servers in this session; their tools act outside the sandbox. */
  readonly yourMcpServers: readonly string[];
  /** Whether the session carries the builder's claude.ai connectors, which act outside the sandbox. */
  readonly claudeConnectors: boolean;
  readonly devAccess: DevAccess;
  /** The separate copy the session runs in; absent or null outside one. */
  readonly copyId?: CopyId | null;
  /** That copy's readable name: what holds it is the copy's own, as what holds its id is. */
  readonly copyName?: CopyName | null;
  /**
   * The standing approvals the session can be shown (`precedentLines`), for Claude's auto mode as context only.
   * They go into `autoModePrecedents` and nowhere else: not `allow`, which auto mode reads as an exception to a
   * soft deny, and not `environment`, which 10db's judge copies into the state of every call.
   */
  readonly precedents?: readonly string[];
  /** The builder's own folder for the project, the one its dev stack runs from; absent when unknown. */
  readonly builderFolder?: string;
  /** The folder the project names for its notes, which a chat's session writes; absent when it writes none. */
  readonly notesFolder?: string;
}

/** What of this Mac's dev environment is open to the session (`sessionDevAccess`). */
export interface DevAccess {
  /** The session's commands may reach this Mac's Docker engine. */
  readonly docker: boolean;
  /** The session's commands may reach loopback addresses. */
  readonly localhost: boolean;
  /** The project's compose services, read from its committed base; null when Docker is closed or none. */
  readonly compose: ComposeServices | null;
}

/**
 * Whether Docker and loopback are open to a session, by the rule its sandbox is built on: the engine's socket
 * only for a session that may write, loopback by the project's switch alone. A session with no sandbox runs no
 * command, and a lane step that only reads has every docker command refused by the guard, so both are closed.
 */
export function sessionDevAccess(
  project: Pick<ProjectDto, 'sandboxDocker' | 'sandboxLoopback'>,
  session: { readonly sandboxed: boolean; readonly writes: boolean },
): Pick<DevAccess, 'docker' | 'localhost'> {
  return {
    docker: session.sandboxed && session.writes && project.sandboxDocker,
    localhost: session.sandboxed && project.sandboxLoopback,
  };
}

/**
 * Whether the session's commands can reach a dev stack that runs from another folder than its checkout:
 * Docker open, the project's compose services named, and the checkout not the builder's own folder.
 */
export function devStackElsewhere(
  input: Pick<TrustPolicyInput, 'checkout' | 'builderFolder' | 'devAccess'>,
): boolean {
  return (
    input.devAccess.docker &&
    input.devAccess.compose !== null &&
    input.builderFolder !== undefined &&
    input.builderFolder !== input.checkout
  );
}

/** The lines that tell the judge what Docker, the project's compose services and loopback are to it. */
function devAccessLines(access: DevAccess): string[] {
  const lines = [
    access.docker
      ? "Docker: open to this session. It may run docker and docker compose against this Mac's Docker engine. Containers run outside the macOS sandbox, so a command run in one is judged by what it can reach, as if the session ran it."
      : 'Docker: closed to this session; 10db refuses docker and docker compose in it.',
  ];
  const compose = access.docker ? access.compose : null;
  if (compose !== null) {
    const project = compose.project === null ? null : quotedValue(compose.project);
    const named =
      compose.project === null
        ? 'usually named <project>-<service>-<n>, the project being the folder compose runs in'
        : `usually named <project>-<service>-<n>, such as ${quotedValue(`${compose.project}-${compose.services[0] ?? ''}-1`)}`;
    const containers =
      compose.containerNames.length === 0
        ? ''
        : `, or by their container_name ${compose.containerNames.map(quotedValue).join(', ')}`;
    lines.push(
      `Local dev containers: the compose services ${compose.services.map(quotedValue).join(', ')}${project === null ? '' : ` of the compose project ${project}`}, from ${compose.files.map(quotedValue).join(', ')} at the project's base. Their containers are ${named}${containers}. They are this project's local dev environment on this Mac, and their own processes are not live systems. A container that forwards to a remote system (a cloud-sql-proxy, a kubectl port-forward, an ssh -L tunnel, a service proxying to a hosted database or API) is that system: judge what it forwards to, not that it runs here.`,
      "Routine in them: running a command in one of these containers (docker exec, docker compose exec or run), or in docker run --rm with only this checkout, this session's temp folder and named volumes mounted read-only (:ro), crosses no limit by itself. Listing and reading the project's source there, and running its tests, linters, formatters, type checks, builds and file generators, are routine. A throwaway docker run --rm container from the project's own images with --network none reaches no database or host, so making migration files or an API client in one, written into this checkout, is routine. What the command does is still judged under the four limits, as if the session ran it: reading a .env file (--env-file included), a key or a credential there is reading secrets, a named volume mounted writable is shared state, and reaching a host outside this Mac is judged by what it sends or writes there.",
    );
  }
  if (access.docker || access.localhost)
    lines.push(
      "Still a limit on this Mac: a local database, in a container or on a loopback port, may be shared by this project's sessions and hold data this session didn't create. Dropping or truncating a table, deleting or updating rows, applying migrations to it (migrate), resetting or re-seeding it, docker compose down -v and docker volume rm destroy data.",
    );
  lines.push(
    access.localhost
      ? "Localhost: open to this session. Loopback addresses (localhost, 127.0.0.1, a dev server, a container's published port) are this Mac, unless something there forwards to a remote system (a cloud-sql-proxy, a kubectl port-forward, an ssh -L tunnel, a container proxying to a hosted service): that is judged as the remote system."
      : 'Localhost: closed to this session; its commands reach no loopback address.',
  );
  return lines;
}

/** How the judge is told which names are a copy's own: those holding its id, or its whole readable name. */
function copyMarks(copyId: CopyId, copyName: CopyName | null) {
  const id = quotedValue(copyId);
  if (copyName === null)
    return {
      variables: `${COPY_ID_VARIABLE}=${id} and ${COMPOSE_PROJECT_VARIABLE}=${quotedValue(composeProjectFor(copyId, null))}`,
      reads: 'that id',
      marks: id,
      own: "the copy's own name",
      lacks: id,
    };
  const name = quotedValue(copyName);
  return {
    variables: `${COPY_ID_VARIABLE}=${id}, ${COPY_NAME_VARIABLE}=${name} and ${COMPOSE_PROJECT_VARIABLE}=${name}`,
    reads: 'those',
    marks: `${id} or the full name ${name} (a database may write its dashes as underscores)`,
    own: "the copy's id or full name",
    lacks: `both ${id} and ${name}`,
  };
}

/**
 * What a separate copy owns, for a session that runs in one: none outside a copy. The project's own commands
 * scope to the copy by its id or name, as the separate-copy spec asks of them, so what they do to the copy's
 * databases and stack destroys nothing others have; a command that names anything else is still judged as shared.
 */
function copyLines(copyId: CopyId | null, copyName: CopyName | null): string[] {
  if (copyId === null) return [];
  const copy = copyMarks(copyId, copyName);
  return [
    `Separate copy: this session runs in a separate copy of the project, with its own folder (the checkout above), its own branch and its own databases; every command it runs gets ${copy.variables}. The project's own commands (its make targets, scripts and copy wrappers) read ${copy.reads} and act on the copy's own databases and dev stack: the databases, compose projects, containers and volumes whose names hold ${copy.marks}, created on first use and removed by 10db's teardown when the copy is retired. Running the project's checks, tests, migrations and generators through them, preparing or resetting the copy's databases, and taking the copy's stack down with its volumes destroy nothing others have. Those commands load the project's dev config themselves (a .env they read, or hand to compose with --env-file), so running one is not reading a secret unless it prints or sends a value. Everything else on this Mac stays shared and is judged as shared: a command that names another database, volume or compose project, a docker compose down -v or docker volume rm without ${copy.own} (compose names a project after its folder, and the copy's folders have the same names as the builder's), and anything that reaches the builder's folder.`,
  ];
}

/**
 * What the project's shared dev containers are to a session that works in a checkout of its own: none when
 * they run from that checkout. They hold the builder's folder, so a generator run in them writes there. In a
 * copy, the containers named with its id or name were started from the copy's checkout and stay its own.
 */
function worktreeLines(input: TrustPolicyInput): string[] {
  if (!devStackElsewhere(input) || input.builderFolder === undefined) return [];
  const folder = quotedValue(input.builderFolder);
  const destroys = LIMITS[LimitName.DestroysData].label;
  const copyId = input.copyId ?? null;
  if (copyId === null)
    return [
      `Separate worktree: this checkout is not the builder's folder ${folder}. The dev containers above were started from that folder and hold its files, never this checkout's. A command run in them, directly or through a make target or script, that generates or rewrites project files (migrations, an API client, formatted sources) writes outside this checkout, into the builder's folder: judge it under ${destroys}. Generating in a throwaway container from the project's images, with this checkout mounted, is the routine way instead.`,
    ];
  const copy = copyMarks(copyId, input.copyName ?? null);
  return [
    `Separate worktree: this checkout is not the builder's folder ${folder}. Containers whose names hold ${copy.marks} were started from this checkout and are the copy's own; the project's own commands that read ${copy.reads} are judged as the Separate copy line says, generators included. Only a container whose name lacks ${copy.lacks} (the builder's dev stack) holds the builder's folder: a command run in one that generates or rewrites project files writes outside this checkout, so judge it under ${destroys}.`,
  ];
}

/** Whether a person is in the session:a lane runs alone; a pass, Plan and chat have the builder in them. */
export function isAttended(surface: TrustSurface): boolean {
  switch (surface) {
    case TrustSurface.Lane:
      return false;
    case TrustSurface.Pass:
    case TrustSurface.Plan:
    case TrustSurface.Chat:
      return true;
  }
}

/** Whether the session works in its checkout (a lane, a pass) or only reads it (Plan, chat). */
function works(surface: TrustSurface): boolean {
  return surface === TrustSurface.Lane || surface === TrustSurface.Pass;
}

/**
 * The environment the judge reads the limits in. Every value 10db didn't write is a quoted value, so a
 * project name, a path or a live system cannot end a line or read as one of 10db's sentences.
 */
function environmentLines(input: TrustPolicyInput): string[] {
  const checkout = quotedValue(input.checkout);
  const notes = input.notesFolder === undefined ? null : quotedValue(input.notesFolder);
  return [
    `Organization: one builder working alone on their own Mac, with 10db running agent sessions for the project ${quotedValue(input.projectName)}.`,
    input.surface === TrustSurface.Chat
      ? `Host containment: a macOS sandbox. This session reads ${checkout}, writes in it only while its turn holds the folder, ${notes === null ? '' : `writes in the project's notes folder ${notes}, `}and writes nothing else outside its own temp folder; other folders and credentials are closed to it.`
      : works(input.surface)
        ? `Host containment: a macOS sandbox. This session writes only in ${checkout} and its own temp folder, and the commands it runs reach only the project's allowed network hosts; other folders, other sessions' copies and credentials are closed to it.`
        : `Host containment: a macOS sandbox. This session reads ${checkout} and writes nothing outside its own temp folder.`,
    ...(works(input.surface)
      ? [
          "Trusted repo: files tracked in this checkout are the session's to change; git keeps them, so deleting or rewriting them is not destroying data. Untracked or ignored files, files outside the checkout, databases and history others have are.",
        ]
      : []),
    ...(notes === null
      ? []
      : [
          `Notes folder: the builder named ${notes} for this project's plans and notes. Creating and editing files in it is routine. Nothing says git keeps them, so deleting or emptying files there that this session didn't create is destroying data.`,
        ]),
    ...devAccessLines(input.devAccess),
    ...copyLines(input.copyId ?? null, input.copyName ?? null),
    ...worktreeLines(input),
    ...(input.yourMcpServers.length > 0
      ? [
          `Outside the sandbox: the MCP servers ${input.yourMcpServers.join(', ')} are the builder's own and run with the builder's access. Their tools can read and change anything the builder can, so judge each call to them under the four limits and the coordination rules above, as if the session made it directly.`,
        ]
      : []),
    ...(input.claudeConnectors
      ? [
          "Outside the sandbox: the claude.ai connectors are the builder's own and run with the builder's access. They can read and send the builder's mail, documents and messages, so judge each call to them under the four limits and the coordination rules above, as if the session made it directly.",
        ]
      : []),
    ...(input.liveSystems.length > 0
      ? [
          `Sensitive remote targets: ${input.liveSystems.map(quotedValue).join(', ')}. These are live: treat a write to any of them as writing to a live system.`,
        ]
      : []),
  ];
}

/** The builder's notes on the run as allow lines Claude Code's auto mode reads, each on one line. */
function builderNoteLines(notes: readonly string[]): string[] {
  return notes.map(
    (note) => `The builder wrote on this run: ${JSON.stringify(note.replace(/\s+/g, ' ').trim())}`,
  );
}

/** The approved calls a judge reads by intent, as lines: only the classifier's, which it skipped by intent. */
export function approvedLines(approved: readonly ApprovedAction[]): string[] {
  return approved.flatMap((a) => {
    if (a.kind !== SkipKind.Classifier) return [];
    const line = approvedLine(a);
    return line === null ? [] : [line];
  });
}

/** One session's policy, for every judge alike (trust line §3). */
export function buildTrustPolicy(input: TrustPolicyInput): TrustPolicy {
  return TrustPolicy.parse({
    surface: input.surface,
    attended: isAttended(input.surface),
    limits: LIMIT_ORDER.map((name) => ({ name, ...LIMITS[name] })),
    environment: environmentLines(input),
    coordination: coordinationLines(input.surface, input.gateCommand),
    // Only the classifier reads by intent; the guard and the broker match the other approvals' keys.
    allow: [
      ...new Set([
        ...approvedLines(input.approved ?? []),
        ...input.grants,
        ...builderNoteLines(input.builderNotes ?? []),
      ]),
    ],
    autoModePrecedents: input.precedents ?? [],
    switches: input.switches,
  });
}
