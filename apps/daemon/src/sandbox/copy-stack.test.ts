import { describe, expect, it } from 'vitest';
import { strayWorkingDir, webBinding, type StackContainer } from './copy-stack';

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
  ports: [{ ip: '127.0.0.1', privatePort: 80, publicPort: 41_234, protocol: 'tcp' }],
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
    expect(
      no([container({ ports: [{ ip: '', privatePort: 80, publicPort: null, protocol: 'tcp' }] })]),
    ).toBe("proxy doesn't publish port 80; the compose file publishes it on 127.0.0.1:${PORT}");
    expect(
      no([
        container({
          ports: [{ ip: '0.0.0.0', privatePort: 80, publicPort: 41_234, protocol: 'tcp' }],
        }),
      ]),
    ).toBe('proxy publishes 80 on 0.0.0.0:41234, not 127.0.0.1:41234');
    expect(
      no([
        container({
          ports: [{ ip: '127.0.0.1', privatePort: 80, publicPort: 8800, protocol: 'tcp' }],
        }),
      ]),
    ).toBe('proxy publishes 80 on 127.0.0.1:8800, not 127.0.0.1:41234');
    // An extra publish off loopback, and a host port published for udp only, are not the web binding.
    const web = { ip: '127.0.0.1', privatePort: 80, publicPort: 41_234, protocol: 'tcp' };
    expect(
      no([
        container({ ports: [web, { ...web, ip: '0.0.0.0', privatePort: 8080, publicPort: 8080 }] }),
      ]),
    ).toBe('proxy publishes 8080 on 0.0.0.0:8080, not 127.0.0.1:41234');
    expect(no([container({ ports: [{ ...web, protocol: 'udp' }] })])).toBe(
      "proxy doesn't publish port 80; the compose file publishes it on 127.0.0.1:${PORT}",
    );
  });
});

describe('the checkout a shared app runs from', () => {
  it('names the folder of a running container that is not under the builder folder', () => {
    const folders = ['/Users/me/Projects/amps', '/private/Users/me/Projects/amps'];
    const at = (workingDir: string | null, running = true) => container({ workingDir, running });
    expect(strayWorkingDir([at('/Users/me/Projects/amps')], folders)).toBeNull();
    expect(strayWorkingDir([at('/private/Users/me/Projects/amps/e2e')], folders)).toBeNull();
    expect(strayWorkingDir([at(null), at('/elsewhere', false)], folders)).toBeNull();
    expect(
      strayWorkingDir([at('/Users/me/Projects/amps'), at('/Users/me/.10db/worktrees/x')], folders),
    ).toBe('/Users/me/.10db/worktrees/x');
  });
});
