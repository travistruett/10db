import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  demuxExecStream,
  GATE_RUN_ENV,
  signalArgv,
  stopGateContainerWork,
  writeMarkingShims,
  type ContainerMarks,
  type GateContainerEngine,
} from './gate-container-work';
import type { ListedContainer } from './lane-containers';

const RUN_ID = '0b7c6f1e-3c1a-4c55-9e0e-2f3b5d0f7a11';
const MARK = `${GATE_RUN_ENV}=${RUN_ID}`;

describe('the docker a gate with Docker on runs', () => {
  let root: string;
  let bin: string;
  let real: string;
  let marker: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'gate-shim-'));
    bin = join(root, 'bin');
    real = join(root, 'real');
    marker = join(root, 'marked');
    mkdirSync(bin);
    mkdirSync(real);
    // The search path holds only the stand-ins: a runner's own docker in /usr/bin would be found.
    // The real CLI stands in as a program that prints each argument it gets on its own line.
    for (const program of ['docker', 'docker-compose']) {
      writeFileSync(join(real, program), '#!/bin/sh\nprintf "%s\\n" "$@"\n');
      chmodSync(join(real, program), 0o755);
    }
    writeMarkingShims(bin, { runId: RUN_ID, marker, searchPath: real });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const run = (program: string, args: readonly string[]): { argv: string[]; status: number } => {
    const result = spawnSync(join(bin, program), args, { encoding: 'utf8', env: { PATH: bin } });
    return { argv: result.stdout.split('\n').slice(0, -1), status: result.status ?? -1 };
  };

  it.each([
    [
      'docker',
      ['compose', 'exec', '-T', 'backend', 'python', '-m', 'pytest', '-n', '4'],
      ['compose', 'exec', '-e', MARK, '-T', 'backend', 'python', '-m', 'pytest', '-n', '4'],
    ],
    [
      'docker',
      ['--context', 'colima', 'compose', '-f', 'dev.yml', 'run', '--rm', 'backend', 'run'],
      [
        '--context',
        'colima',
        'compose',
        '-f',
        'dev.yml',
        'run',
        '-e',
        MARK,
        '--rm',
        'backend',
        'run',
      ],
    ],
    ['docker', ['exec', '-i', 'db', 'psql'], ['exec', '-e', MARK, '-i', 'db', 'psql']],
    ['docker', ['container', 'run', 'alpine'], ['container', 'run', '-e', MARK, 'alpine']],
    ['docker-compose', ['exec', 'backend', 'true'], ['exec', '-e', MARK, 'backend', 'true']],
  ])('marks what %s %j starts in a container', (program, args, expected) => {
    const { argv, status } = run(program, args);
    expect(status).toBe(0);
    expect(argv).toEqual(expected);
    expect(existsSync(marker)).toBe(true);
  });

  it.each([
    ['compose', 'up', '-d'],
    ['compose', 'logs', 'exec'],
    ['ps', '--format', 'run'],
  ])('passes %j through untouched and marks nothing', (...args) => {
    const { argv, status } = run('docker', args);
    expect(status).toBe(0);
    expect(argv).toEqual(args);
    expect(existsSync(marker)).toBe(false);
  });

  it('fails as a shell does when there is no real docker', () => {
    rmSync(join(real, 'docker'));
    expect(run('docker', ['compose', 'exec', 'backend', 'true']).status).toBe(127);
    expect(existsSync(marker)).toBe(false);
  });
});

// The script reads `/proc`, as a Linux container has it; macOS has none.
it.runIf(process.platform === 'linux')(
  'the script run in a container signals only the processes that carry the run’s mark',
  async () => {
    const env = { PATH: '/usr/bin:/bin' };
    const marked = spawn('sleep', ['60'], { env: { ...env, [GATE_RUN_ENV]: RUN_ID } });
    const other = spawn('sleep', ['60'], { env: { ...env, [GATE_RUN_ENV]: 'another-run' } });
    const exited = new Promise<NodeJS.Signals | null>((resolve) => {
      marked.on('exit', (_code, signal) => {
        resolve(signal);
      });
    });
    try {
      const [file = 'sh', ...args] = signalArgv('TERM', RUN_ID);
      const result = spawnSync(file, args, { encoding: 'utf8', env });
      expect(result.status).toBe(0);
      expect(result.stdout).toBe(`${String(marked.pid)} sleep 60 \n`);
      expect(await exited).toBe('SIGTERM');
      expect(other.exitCode).toBeNull();
      expect(other.signalCode).toBeNull();
    } finally {
      marked.kill('SIGKILL');
      other.kill('SIGKILL');
    }
  },
);

it('splits the engine’s attached stream into stdout and stderr', () => {
  const frame = (stream: number, text: string): Buffer => {
    const body = Buffer.from(text, 'utf8');
    const header = Buffer.alloc(8);
    header.writeUInt8(stream, 0);
    header.writeUInt32BE(body.length, 4);
    return Buffer.concat([header, body]);
  };
  const bytes = Buffer.concat([frame(1, '12 pytest\n'), frame(2, 'warn\n'), frame(1, '13 x\n')]);
  expect(demuxExecStream(bytes)).toEqual({ stdout: '12 pytest\n13 x\n', stderr: 'warn\n' });
});

describe('the end of a gate that started work in containers', () => {
  const listed = (name: string): ListedContainer => ({
    id: `id-${name}`,
    names: [`/${name}`],
    image: 'app',
    binds: [],
    composeDir: null,
    composeProject: null,
    socket: '/var/run/docker.sock',
  });

  it('stops the containers it ran, TERMs then KILLs its own processes, and leaves the rest alone', async () => {
    const marks: Record<string, ContainerMarks> = {
      'amps-backend-1': { env: ['PATH=/usr/bin'], execIds: ['e1', 'e2'] },
      'amps-db-1': { env: ['PATH=/usr/bin'], execIds: ['e3'] },
      'amps-cache-1': { env: [], execIds: [] },
      'amps-backend-run-1': { env: ['PATH=/usr/bin', MARK], execIds: [] },
      'other-run-1': { env: [`${GATE_RUN_ENV}=another-run`], execIds: [] },
    };
    // What each container answers, by signal: the backend's pytest survives TERM; the db holds no mark.
    const answers: Record<string, Record<string, string>> = {
      'amps-backend-1': {
        TERM: '41 python -m test_utils.run_tests\n52 pytest -n 4 \n',
        KILL: '52 pytest -n 4\n',
      },
      'amps-db-1': { TERM: '', KILL: '' },
    };
    const ran: string[] = [];
    const stopped: string[] = [];
    const waits: number[] = [];
    const engine: GateContainerEngine = {
      list: () => Promise.resolve({ containers: Object.keys(marks).map(listed), failed: [] }),
      marks: (c) => Promise.resolve(marks[c.names[0]?.slice(1) ?? ''] ?? null),
      stop: (c) => {
        stopped.push(c.names[0] ?? '');
        return Promise.resolve();
      },
      run: (c, argv) => {
        const name = c.names[0]?.slice(1) ?? '';
        const signal = argv[4] ?? '';
        expect(argv).toEqual(signalArgv(signal === 'KILL' ? 'KILL' : 'TERM', RUN_ID));
        ran.push(`${name} ${signal}`);
        return Promise.resolve(answers[name]?.[signal] ?? '');
      },
    };

    const work = await stopGateContainerWork(engine, RUN_ID, {
      graceMs: 7,
      wait: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });

    expect(stopped).toEqual(['/amps-backend-run-1']);
    expect(work.stoppedContainers).toEqual(['amps-backend-run-1']);
    expect(ran).toEqual(['amps-backend-1 TERM', 'amps-db-1 TERM', 'amps-backend-1 KILL']);
    expect(waits).toEqual([7]);
    expect(work.signalled).toEqual([
      {
        container: 'amps-backend-1',
        pid: 41,
        command: 'python -m test_utils.run_tests',
        signal: 'TERM',
      },
      { container: 'amps-backend-1', pid: 52, command: 'pytest -n 4', signal: 'TERM' },
      { container: 'amps-backend-1', pid: 52, command: 'pytest -n 4', signal: 'KILL' },
    ]);
    expect(work.failures).toEqual([]);
  });
});
