import { AppUrl, CopyId, CopyName, CopyProfile } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import type { CopyStacks, StackContainer } from '../sandbox';
import { capturePublisher, publisherStillHeld } from './publisher-proof';

const copyId = CopyId.parse('0123456789ab');
const input = {
  copyId,
  copyName: CopyName.parse('held-copy'),
  folder: '/workspace/copy',
  port: 18_880,
  appUrl: AppUrl.parse('http://127.0.0.1:18880'),
  profile: CopyProfile.parse({
    compose: { files: ['compose.yml'], web: { service: 'proxy', port: 80 }, health: [] },
    teardown: { name: 'Drop', command: 'true' },
  }),
};
const publication = (): StackContainer['ports'][number] => ({
  ip: '127.0.0.1',
  privatePort: 80,
  publicPort: input.port,
  protocol: 'tcp',
});
const exact = (): StackContainer => ({
  id: '0123456789abcdef'.repeat(4),
  socket: '/engine.sock',
  project: 'held-copy',
  service: 'proxy',
  workingDir: input.folder,
  running: true,
  ports: [publication()],
});

const changedPort = (change: Partial<StackContainer['ports'][number]>): StackContainer => ({
  ...exact(),
  ports: [{ ...publication(), ...change }],
});

function stacks(read: () => readonly StackContainer[]): CopyStacks {
  return {
    containersOf: (project) =>
      Promise.resolve({
        engineDown: false,
        containers: read().filter((container) => container.project === project),
      }),
    stackOnPort: (port) =>
      Promise.resolve(
        read().filter((container) =>
          container.ports.some((published) => published.publicPort === port),
        ),
      ),
  };
}

describe('a runtime launch Compose publisher', () => {
  it('captures an action-only app from its unique observed service and private port', async () => {
    const observed = {
      ...exact(),
      service: 'app',
      ports: [{ ...publication(), privatePort: 8080 }],
    };
    const proof = await capturePublisher(
      stacks(() => [observed]),
      { ...input, profile: null },
    );
    expect(proof).toMatchObject({
      kind: 'held',
      proof: { service: 'app', privatePort: 8080 },
    });
  });

  it('captures one exact publication and refuses every replacement or ambiguous reading', async () => {
    let containers: readonly StackContainer[] = [exact()];
    const engine = stacks(() => containers);
    const proof = await capturePublisher(engine, input);
    expect(proof.kind).toBe('held');
    if (proof.kind !== 'held') throw new Error('no publisher was captured');
    await expect(publisherStillHeld(engine, proof.proof)).resolves.toBe(true);

    const replacements: readonly StackContainer[][] = [
      [{ ...exact(), id: 'fedcba9876543210'.repeat(4) }],
      [{ ...exact(), socket: '/other-engine.sock' }],
      [{ ...exact(), project: 'another-copy' }],
      [{ ...exact(), workingDir: '/workspace/another-copy' }],
      [{ ...exact(), service: 'web' }],
      [{ ...exact(), running: false }],
      [changedPort({ ip: '0.0.0.0' })],
      [changedPort({ privatePort: 8080 })],
      [exact(), { ...exact(), id: 'fedcba9876543210'.repeat(4) }],
    ];
    for (const replacement of replacements) {
      containers = replacement;
      await expect(publisherStillHeld(engine, proof.proof)).resolves.toBe(false);
    }
  });

  it('distinguishes no Compose app from a publication that failed exact proof', async () => {
    await expect(
      capturePublisher(
        stacks(() => [exact(), { ...exact(), id: 'b'.repeat(64) }]),
        input,
      ),
    ).resolves.toEqual({ kind: 'refused' });
    await expect(
      capturePublisher(
        {
          containersOf: () => Promise.reject(new Error('unreadable')),
          stackOnPort: () => Promise.resolve([exact()]),
        },
        input,
      ),
    ).resolves.toEqual({ kind: 'refused' });
    await expect(
      capturePublisher(
        stacks(() => []),
        { ...input, profile: null },
      ),
    ).resolves.toEqual({
      kind: 'none',
    });
    await expect(
      capturePublisher(
        stacks(() => []),
        input,
      ),
    ).resolves.toEqual({ kind: 'refused' });
  });

  it('requires the exact numeric app origin and a complete unique engine publication', async () => {
    const invalid: readonly StackContainer[] = [
      { ...exact(), id: 'short' },
      { ...exact(), service: '   ' },
      changedPort({ privatePort: 0 }),
      changedPort({ privatePort: 65_536 }),
      changedPort({ protocolDeclared: false }),
    ];
    for (const container of invalid) {
      await expect(
        capturePublisher(
          stacks(() => [container]),
          input,
        ),
      ).resolves.toEqual({
        kind: 'refused',
      });
    }
    await expect(
      capturePublisher(
        stacks(() => [exact()]),
        {
          ...input,
          appUrl: AppUrl.parse('http://localhost:18880'),
        },
      ),
    ).resolves.toEqual({ kind: 'refused' });
    await expect(
      capturePublisher(
        stacks(() => [exact()]),
        {
          ...input,
          appUrl: AppUrl.parse('http://127.0.0.1:18881'),
        },
      ),
    ).resolves.toEqual({ kind: 'refused' });

    await expect(
      capturePublisher(
        stacks(() => [changedPort({ publicPort: 18881 })]),
        {
          ...input,
          profile: null,
          appUrl: AppUrl.parse('http://127.0.0.1:18881'),
        },
      ),
    ).resolves.toEqual({ kind: 'refused' });

    const second = {
      ...exact(),
      id: 'fedcba9876543210'.repeat(4),
      service: 'worker',
      ports: [publication()],
    };
    const strictReads: boolean[] = [];
    await expect(
      capturePublisher(
        {
          stackOnPort: (_port, options) => {
            strictReads.push(options?.requireAll === true);
            return Promise.resolve([exact()]);
          },
          containersOf: (_project, options) => {
            strictReads.push(options?.requireAll === true);
            return Promise.resolve({ engineDown: false, containers: [exact(), second] });
          },
        },
        input,
      ),
    ).resolves.toEqual({ kind: 'refused' });
    expect(strictReads).toEqual([true, true]);
  });
});
