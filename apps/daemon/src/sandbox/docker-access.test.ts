import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dockerAccess, dockerEnvNames } from './docker-access';

const HOME = '/Users/builder';

describe('dockerAccess', () => {
  it('opens the engine sockets, the one DOCKER_HOST names, and the CLI files, and nothing else', () => {
    const { sockets, reads, writes } = dockerAccess(HOME, {});
    expect
      .soft(sockets, 'Docker Desktop, Colima, OrbStack and Rancher Desktop sockets')
      .toEqual(
        expect.arrayContaining([
          '/var/run/docker.sock',
          `${HOME}/.docker/run/docker.sock`,
          `${HOME}/.colima/default/docker.sock`,
          `${HOME}/.orbstack/run/docker.sock`,
          `${HOME}/.rd/docker.sock`,
        ]),
      );
    expect
      .soft(reads, 'the CLI, its plugins and the contexts it reads')
      .toEqual(
        expect.arrayContaining([
          '/Applications/Docker.app',
          '/Applications/OrbStack.app/Contents/MacOS/xbin',
          `${HOME}/.docker/config.json`,
          `${HOME}/.docker/cli-plugins`,
          `${HOME}/.docker/contexts`,
          `${HOME}/.docker/buildx`,
          `${HOME}/.orbstack/bin/docker`,
          `${HOME}/Applications/OrbStack.app/Contents/MacOS/xbin`,
        ]),
      );
    expect
      .soft(writes, "buildx's builder state, the one write")
      .toEqual([`${HOME}/.docker/buildx`]);
    expect
      .soft(
        [...new Set([...reads, ...writes].filter((path) => path.startsWith(`${HOME}/.docker/`)))]
          .map((path) => path.slice(`${HOME}/.docker/`.length))
          .sort(),
        'nothing else of ~/.docker',
      )
      .toEqual(['bin', 'buildx', 'cli-plugins', 'config.json', 'contexts']);

    expect
      .soft(dockerAccess(HOME, { DOCKER_HOST: 'unix:///opt/vm/docker.sock' }).sockets, 'unix host')
      .toContain('/opt/vm/docker.sock');
    const tcp = dockerAccess(HOME, { DOCKER_HOST: 'tcp://10.0.0.5:2375' }).sockets;
    expect.soft(tcp, 'tcp host').not.toContain('10.0.0.5:2375');
    expect
      .soft(
        tcp.every((path) => path.startsWith('/')),
        'tcp host: only paths',
      )
      .toBe(true);
    const unspellable = dockerAccess(HOME, { DOCKER_HOST: 'unix:///opt/a*b/docker.sock' }).sockets;
    expect
      .soft(
        unspellable.some((path) => path.includes('*')),
        'a socket the profile cannot spell',
      )
      .toBe(false);

    // A lane holds a write grant on buildx, so it can put a link there: the next profile must not
    // follow it.
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'docker-access-')));
    try {
      mkdirSync(join(home, '.docker'));
      mkdirSync(join(home, 'elsewhere'));
      symlinkSync(join(home, 'elsewhere'), join(home, '.docker', 'buildx'));
      const linked = dockerAccess(home, {});
      expect.soft(linked.writes, 'a buildx that is a link: no write').toEqual([]);
      expect
        .soft(
          linked.reads.filter((path) => path.endsWith('/buildx') || path.includes('elsewhere')),
          'a buildx that is a link: neither it nor its target is read',
        )
        .toEqual([]);

      // A linked ~/.docker is the builder's own: buildx opens under its real path too, before
      // buildx has made it.
      mkdirSync(join(home, 'dotfiles'));
      mkdirSync(join(home, 'other'));
      symlinkSync(join(home, 'dotfiles'), join(home, 'other', '.docker'));
      expect
        .soft(dockerAccess(join(home, 'other'), {}).writes, 'a linked ~/.docker')
        .toEqual([join(home, 'other', '.docker', 'buildx'), join(home, 'dotfiles', 'buildx')]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('dockerEnvNames', () => {
  it('lets the names that point the CLI at the engine through, and no credential', () => {
    const passed = dockerEnvNames({
      DOCKER_HOST: 'unix:///x',
      DOCKER_CONTEXT: 'desktop-linux',
      COMPOSE_PROJECT_NAME: 'amps',
      COMPOSE_FILE: 'docker-compose.yml',
      DOCKER_AUTH_CONFIG: '{}',
      DOCKER_CONFIG: '/tmp/x',
      OTHER: '1',
    });
    expect(passed.sort()).toEqual([
      'COMPOSE_FILE',
      'COMPOSE_PROJECT_NAME',
      'DOCKER_CONTEXT',
      'DOCKER_HOST',
    ]);
  });
});
