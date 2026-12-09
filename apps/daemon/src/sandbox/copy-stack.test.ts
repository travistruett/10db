import { describe, expect, it } from 'vitest';
import { webBinding, type StackContainer } from './copy-stack';

const FOLDER = '/Users/me/.10db/worktrees/abc/copy';
const want = {
  project: 'ampsio-fix-ab12',
  folders: [FOLDER, `/private${FOLDER}`],
  service: 'proxy',
  port: 80,
  hostPort: 41_234,
};

const container = (change: Partial<StackContainer> = {}): StackContainer => ({
  id: 'c1',
  socket: '/var/run/docker.sock',
  project: want.project,
  service: 'proxy',
  workingDir: FOLDER,
  running: true,
  ports: [{ ip: '127.0.0.1', privatePort: 80, publicPort: 41_234 }],
  ...change,
});

describe('the copy stack web binding', () => {
  it('names what is wrong, in order, and accepts only the copy publishing its port on loopback', () => {
    expect(webBinding([container()], want)).toEqual({ ok: true });
    // The engine reports a link's real path.
    expect(webBinding([container({ workingDir: `/private${FOLDER}/e2e` })], want)).toEqual({
      ok: true,
    });

    const no = (list: readonly StackContainer[]): string | null => {
      const answer = webBinding(list, want);
      return answer.ok ? null : answer.problem;
    };
    expect(no([])).toBe("The copy's stack has no running proxy");
    expect(no([container({ running: false })])).toBe("The copy's stack has no running proxy");
    expect(no([container({ service: 'backend' })])).toBe("The copy's stack has no running proxy");
    expect(no([container({ workingDir: '/Users/me/Projects/amps' })])).toBe(
      'proxy runs from another folder, not the copy',
    );
    expect(no([container({ workingDir: null })])).toBe(
      'proxy runs from another folder, not the copy',
    );
    expect(no([container({ ports: [{ ip: '', privatePort: 80, publicPort: null }] })])).toBe(
      "proxy doesn't publish port 80; the compose file publishes it on 127.0.0.1:${PORT}",
    );
    expect(
      no([container({ ports: [{ ip: '0.0.0.0', privatePort: 80, publicPort: 41_234 }] })]),
    ).toBe('proxy publishes 80 on 0.0.0.0:41234, not 127.0.0.1:${PORT}');
    expect(
      no([container({ ports: [{ ip: '127.0.0.1', privatePort: 80, publicPort: 8800 }] })]),
    ).toBe('proxy publishes 80 on 127.0.0.1:8800, not 127.0.0.1:${PORT}');
  });
});
