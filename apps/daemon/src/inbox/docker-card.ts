import {
  BuilderOwns,
  InboxKind,
  type InboxAnswer,
  type InboxItemDto,
  type ProjectId,
  Urgency,
} from '@10db/contracts';
import { patchProject, type WriteContext } from '@10db/db';
import { fitTitle, nameIn } from './card-words';
import type { InboxService } from './service';
import { BY_ANSWER, CardTier, decidedByBuilder } from './card-tier';

/**
 * Why 10db turned Docker on: only what the committed base branch shows. A docker call a gate ran
 * and the sandbox refused is not a reason, because lane-written code can make one.
 */
export const DockerWhy = {
  /** The gate command or its Makefile target was seen to call docker. */
  Called: 'called',
} as const;
export type DockerWhy = (typeof DockerWhy)[keyof typeof DockerWhy];

const REASON: Readonly<Record<DockerWhy, string>> = {
  [DockerWhy.Called]:
    "The command that runs the project's checks (or the Makefile target or script it runs) calls docker, which sandboxed checks can't run without it.",
};

/**
 * The notice 10db leaves when it turns a project's Docker switch on by itself: what it did and why,
 * with the warning the switch carries and where to turn it off. It asks nothing; Settings › Sandbox
 * records the builder's choice, which 10db's own turning on never overrides
 * (`projects.sandbox_docker_opt_out`). The key is the project's, so a notice swept from an older card of
 * it (`daemon/notice-sweep.ts`) matches.
 */
export function postDockerOnNotice(
  deps: { readonly inbox: Pick<InboxService, 'notice'> },
  input: {
    readonly project: { readonly id: ProjectId; readonly name: string };
    readonly why: DockerWhy;
  },
): void {
  deps.inbox.notice({
    tier: CardTier.Notice,
    projectId: input.project.id,
    taskId: null,
    key: `docker-on:${input.project.id}`,
    tone: 'info',
    line: `Docker is on for ${input.project.name}'s checks and tasks`,
    body: [
      REASON[input.why],
      'A container can mount any folder on this Mac and reach every local port, so a check or task with Docker can reach outside the sandbox, past Allow localhost too.',
      'Settings › Sandbox has the switch; if you turn it off, 10db will not turn it on again.',
    ].join('\n'),
  });
}

const DOCKER_NEEDED_DETAIL = 'dockerNeeded';

/** The answers the note a refused docker leaves offers; the card shows them as written. */
const DockerNeededChoice = {
  TurnOn: 'Turn Docker on',
  KeepOff: 'Keep it off',
} as const;
type DockerNeededChoice = (typeof DockerNeededChoice)[keyof typeof DockerNeededChoice];

/** The fold key of a project's note that a gate asked for Docker; one per project, ever. */
export function dockerNeededFoldKey(projectId: ProjectId): string {
  return `docker-needed:${projectId}`;
}

/**
 * The one note a refused docker leaves. A refusal turns nothing on and reruns nothing: the gate runs
 * lane-written code, so the builder decides whether the project gets Docker. Both answers are that
 * decision, made in Settings' terms: Turn Docker on sets the switch, Keep it off records the
 * builder's opt-out, so the note is not raised again (`auto-docker.ts` also raises none once one was
 * answered).
 */
export function raiseDockerMayBeNeededNote(
  deps: { readonly inbox: InboxService },
  input: { readonly project: { readonly id: ProjectId; readonly name: string } },
): InboxItemDto {
  return deps.inbox.flag({
    projectId: input.project.id,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: fitTitle(`Turn Docker on for ${nameIn(input.project.name)}?`),
    brief: {
      happened: 'A check ran docker, the sandbox refused it, and the check failed.',
      yours:
        'Docker can mount any folder on this Mac, so a check or task with it can reach outside the sandbox: only you can turn it on.',
      did: ['Saw a check run docker and the sandbox refuse it.', 'Left Docker off.'],
      ifLeft: 'Docker stays off, and checks that need it keep failing.',
    },
    body: [
      'A check ran docker, which the sandbox refused, and the check failed. The check asked for Docker.',
      'Docker is off for this project. It can mount any host folder into a container, so a check or task with Docker can reach outside the sandbox, and 10db does not turn it on because a check asked.',
      'Settings › Sandbox has the switch, or answer here.',
    ].join('\n'),
    options: [
      {
        label: DockerNeededChoice.TurnOn,
        description:
          'Checks and every task in this project can use docker compose, which can reach any folder on this Mac.',
      },
      {
        label: DockerNeededChoice.KeepOff,
        description: 'Docker stays off, checks keep the refusal, and 10db does not ask again.',
      },
    ],
    recommendation: null,
    detail: { [DOCKER_NEEDED_DETAIL]: true },
    foldKey: dockerNeededFoldKey(input.project.id),
  });
}

/**
 * An answer on the Docker-needed note sets the project's switch in the answer's own transaction, as the
 * builder's own setting does: Turn Docker on turns it on, Keep it off turns it off as a choice 10db keeps.
 * Any other card is left alone.
 */
export function applyDockerChoice(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
): void {
  if (item.kind !== InboxKind.Flag) return;
  if (item.detail?.[DOCKER_NEEDED_DETAIL] !== true) return;
  if (answer.choice === DockerNeededChoice.TurnOn)
    patchProject(ctx, item.projectId, { sandboxDocker: true });
  else if (answer.choice === DockerNeededChoice.KeepOff)
    patchProject(ctx, item.projectId, { sandboxDocker: false });
}
