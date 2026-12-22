import { setTimeout as delay } from 'node:timers/promises';
import {
  composeProjectFor,
  type AppUrl,
  type CopyId,
  type CopyName,
  type CopyProfile,
} from '@10db/contracts';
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
  readonly appUrl: AppUrl;
}

export type PublisherCapture =
  | { readonly kind: 'none' | 'refused' }
  | { readonly kind: 'held'; readonly proof: PublisherProof };

interface PublisherInput {
  readonly copyId: CopyId;
  readonly copyName: CopyName | null;
  readonly folder: string;
  readonly port: number;
  readonly appUrl: AppUrl;
  readonly profile: CopyProfile | null;
}

const FULL_CONTAINER_ID = /^[0-9a-f]{64}$/;

function exactOrigin(input: PublisherInput): boolean {
  const parsed = new URL(input.appUrl);
  return parsed.hostname === '127.0.0.1' && parsed.port === String(input.port);
}

function publicationOf(container: StackContainer, input: PublisherInput): PublisherProof | null {
  const project = composeProjectFor(input.copyId, input.copyName);
  const workingDir = realOrSelf(input.folder);
  const service = container.service;
  if (
    !container.running ||
    !FULL_CONTAINER_ID.test(container.id) ||
    container.project !== project ||
    service === null ||
    service.trim() === '' ||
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
    !Number.isInteger(published.privatePort) ||
    published.privatePort < 1 ||
    published.privatePort > 65_535 ||
    (input.profile !== null && published.privatePort !== input.profile.compose.web.port) ||
    published.protocol !== 'tcp' ||
    published.protocolDeclared === false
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
    appUrl: input.appUrl,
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
    published.protocol === 'tcp' &&
    published.protocolDeclared !== false
  );
}

function oneProjectPublisher(
  containers: readonly StackContainer[],
  proof: PublisherProof,
): boolean {
  const onPort = containers.filter(
    (container) =>
      container.running &&
      container.ports.some((publication) => publication.publicPort === proof.hostPort),
  );
  return onPort.length === 1 && onPort[0] !== undefined && samePublisher(onPort[0], proof);
}

/** How many times an engine that gave no answer is asked before the proof fails, and the wait between two. */
const READ_TRIES = 3;
const READ_RETRY_MS = 200;

/**
 * The engines' answer to one proof read. A read that throws says nothing about the publisher, so it is asked
 * again; an answer, whatever it says, is final, and with none at all the proof still fails.
 */
async function answerOf<T>(read: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries += 1) {
    try {
      return await read();
    } catch (error) {
      if (tries === READ_TRIES) throw error;
      await delay(READ_RETRY_MS);
    }
  }
}

const onPortOf = (stacks: CopyStacks, port: number): Promise<readonly StackContainer[]> =>
  answerOf(() => stacks.stackOnPort(port, { requireAll: true }));

const projectOf = (stacks: CopyStacks, project: string): ReturnType<CopyStacks['containersOf']> =>
  answerOf(() => stacks.containersOf(project, { requireAll: true }));

/** Captures one unambiguous publisher. A later lease never discovers a replacement. */
export async function capturePublisher(
  stacks: CopyStacks,
  input: PublisherInput,
): Promise<PublisherCapture> {
  try {
    const onPort = await onPortOf(stacks, input.port);
    if (onPort.length === 0) {
      if (input.profile !== null) return { kind: 'refused' };
      // An action can print an address on a different port. A Compose service there is
      // never the assigned publisher, even when the assigned port itself is empty.
      const origin = new URL(input.appUrl);
      const port = Number(origin.port || (origin.protocol === 'https:' ? '443' : '80'));
      if (port !== input.port && (await onPortOf(stacks, port)).length > 0)
        return { kind: 'refused' };
      return { kind: 'none' };
    }
    if (!exactOrigin(input) || onPort.length !== 1) return { kind: 'refused' };
    const [only] = onPort;
    if (only === undefined) return { kind: 'refused' };
    const proof = publicationOf(only, input);
    if (proof === null) return { kind: 'refused' };
    const project = await projectOf(stacks, proof.project);
    if (project.engineDown || !oneProjectPublisher(project.containers, proof))
      return { kind: 'refused' };
    return { kind: 'held', proof };
  } catch {
    return { kind: 'refused' };
  }
}

/** Whether the engine still reports only the publication captured for this launch. */
export async function publisherStillHeld(
  stacks: CopyStacks,
  proof: PublisherProof,
): Promise<boolean> {
  try {
    const onPort = await onPortOf(stacks, proof.hostPort);
    const [only] = onPort;
    if (onPort.length !== 1 || only === undefined || !samePublisher(only, proof)) return false;
    const project = await projectOf(stacks, proof.project);
    return !project.engineDown && oneProjectPublisher(project.containers, proof);
  } catch {
    return false;
  }
}
