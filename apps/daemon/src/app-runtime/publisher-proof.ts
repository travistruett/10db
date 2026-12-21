import { composeProjectFor, type CopyId, type CopyName, type CopyProfile } from '@10db/contracts';
import { realOrSelf, type CopyStacks, type StackContainer } from '../sandbox';

/** The exact Compose publication a runtime launch found once its app was ready. */
export interface PublisherProof {
  readonly socket: string;
  readonly containerId: string;
  readonly project: string;
  readonly service: string;
  readonly workingDir: string;
  readonly hostIp: '127.0.0.1';
  readonly hostPort: number;
  readonly privatePort: number;
}

interface PublisherInput {
  readonly copyId: CopyId;
  readonly copyName: CopyName | null;
  readonly folder: string;
  readonly port: number;
  readonly profile: CopyProfile | null;
}

function publicationOf(container: StackContainer, input: PublisherInput): PublisherProof | null {
  const project = composeProjectFor(input.copyId, input.copyName);
  const workingDir = realOrSelf(input.folder);
  const service = container.service;
  if (
    !container.running ||
    container.project !== project ||
    service === null ||
    service === '' ||
    (input.profile !== null && service !== input.profile.compose.web.service) ||
    container.workingDir !== workingDir
  ) {
    return null;
  }
  const publications = container.ports.filter((port) => port.publicPort === input.port);
  if (publications.length !== 1) return null;
  const [published] = publications;
  if (
    published === undefined ||
    published.ip !== '127.0.0.1' ||
    published.privatePort < 1 ||
    (input.profile !== null && published.privatePort !== input.profile.compose.web.port) ||
    published.protocol !== 'tcp'
  ) {
    return null;
  }
  return {
    socket: container.socket,
    containerId: container.id,
    project,
    service,
    workingDir,
    hostIp: '127.0.0.1',
    hostPort: input.port,
    privatePort: published.privatePort,
  };
}

function samePublisher(container: StackContainer, proof: PublisherProof): boolean {
  if (
    !container.running ||
    container.socket !== proof.socket ||
    container.id !== proof.containerId ||
    container.project !== proof.project ||
    container.service !== proof.service ||
    container.workingDir !== proof.workingDir
  ) {
    return false;
  }
  const publications = container.ports.filter((port) => port.publicPort === proof.hostPort);
  const [published] = publications;
  return (
    publications.length === 1 &&
    published?.ip === proof.hostIp &&
    published.privatePort === proof.privatePort &&
    published.protocol === 'tcp'
  );
}

/** Captures one unambiguous publisher. A later lease never discovers a replacement. */
export async function capturePublisher(
  stacks: CopyStacks,
  input: PublisherInput,
): Promise<PublisherProof | null> {
  try {
    const onPort = await stacks.stackOnPort(input.port);
    if (onPort.length !== 1) return null;
    const [only] = onPort;
    if (only === undefined) return null;
    const proof = publicationOf(only, input);
    if (proof === null) return null;
    const project = await stacks.containersOf(proof.project);
    if (project.engineDown) return null;
    return project.containers.filter((container) => samePublisher(container, proof)).length === 1
      ? proof
      : null;
  } catch {
    return null;
  }
}

/** Whether the engine still reports only the publication captured for this launch. */
export async function publisherStillHeld(
  stacks: CopyStacks,
  proof: PublisherProof,
): Promise<boolean> {
  try {
    const onPort = await stacks.stackOnPort(proof.hostPort);
    const [only] = onPort;
    if (onPort.length !== 1 || only === undefined || !samePublisher(only, proof)) return false;
    const project = await stacks.containersOf(proof.project);
    return (
      !project.engineDown &&
      project.containers.filter((container) => samePublisher(container, proof)).length === 1
    );
  } catch {
    return false;
  }
}
