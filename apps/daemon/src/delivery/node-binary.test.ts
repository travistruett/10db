import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { testDir } from '../../test/fixtures';
import { chooseNode, resolveNode } from './node-binary';
import { nodePinFrom } from './node-pin';

describe('the node a project pins', () => {
  it.each([
    ['mise.toml string', { 'mise.toml': '[tools]\nnode = "26.13.0"\n' }, '26.13.0', 'mise.toml'],
    ['mise.toml array', { '.mise.toml': '[tools]\nnode = ["26", "24"]\n' }, '26', '.mise.toml'],
    [
      'mise.toml table',
      { '.config/mise.toml': '[tools]\nnode = { version = "26.13" }\n' },
      '26.13',
      '.config/mise.toml',
    ],
    ['tool-versions', { '.tool-versions': 'nodejs 26.13.0 24.0.0\n' }, '26.13.0', '.tool-versions'],
    ['nvmrc', { '.nvmrc': 'v26.13.0\n' }, '26.13.0', '.nvmrc'],
    ['engines', { 'package.json': '{"engines":{"node":">=26 <27"}}' }, '>=26 <27', 'package.json'],
    [
      'mise before engines',
      { 'mise.toml': '[tools]\nnode = "26.13.0"\n', 'package.json': '{"engines":{"node":">=20"}}' },
      '26.13.0',
      'mise.toml',
    ],
    [
      'a spec nobody can decide falls through',
      { 'mise.toml': '[tools]\nnode = "lts"\n', 'package.json': '{"engines":{"node":"^26"}}' },
      '^26',
      'package.json',
    ],
  ])('reads %s', (_name, files, spec, source) => {
    expect(nodePinFrom(files)).toEqual({ spec, source });
  });

  it.each([
    ['lts', { 'mise.toml': '[tools]\nnode = "lts"\n' }],
    ['latest', { '.nvmrc': 'latest\n' }],
    ['a file that is not TOML', { 'mise.toml': '[tools\n' }],
    ['no node', { 'mise.toml': '[tools]\npython = "3.13"\n' }],
  ])('pins nothing for %s', (_name, files) => {
    expect(nodePinFrom(files)).toBeNull();
  });
});

describe('choosing the node for a project that pins one', () => {
  it.each([
    [
      'the exact pin installed beside the global',
      '26.13.0',
      '25.2.1',
      ['24.23.0', '26.13.0'],
      '26.13.0',
    ],
    ['the newest of a prefix', '26', '25.2.1', ['24.23.0', '26.12.1', '26.13.0'], '26.13.0'],
    ['a range', '>=26 <27', null, ['24.23.0', '26.11.1', '27.0.0'], '26.11.1'],
    ['a caret', '^26.12.0', null, ['26.11.1', '26.12.1', '26.13.0', '27.0.0'], '26.13.0'],
    ['a tilde', '~26.12', null, ['26.12.0', '26.12.1', '26.13.0'], '26.12.1'],
    ['alternatives', '24 || 26.13.0', null, ['22.1.0', '26.13.0'], '26.13.0'],
  ])('runs an installed node for %s', (_name, spec, onPath, installed, version) => {
    expect(chooseNode(spec, onPath, installed)).toEqual({ kind: 'installed', version });
  });

  it('keeps the PATH when its node is in the pin and none is installed', () => {
    expect(chooseNode('>=25', '25.2.1', ['24.23.0'])).toEqual({ kind: 'default' });
  });

  it.each([
    ['only another major installed', '26.13.0', '25.2.1', ['24.23.0']],
    ['nothing installed', '26.13.0', null, []],
    ['the patch is older than the pin', '>=26.13.0', '26.12.1', ['26.12.1']],
  ])('is missing with %s', (_name, spec, onPath, installed) => {
    expect(chooseNode(spec, onPath, installed)).toEqual({ kind: 'missing' });
  });
});

describe('finding the node on the PATH', () => {
  it('passes over a folder named node for the program after it', async () => {
    const root = testDir('node-path-');
    mkdirSync(join(root, 'first', 'node'), { recursive: true });
    mkdirSync(join(root, 'second'));
    writeFileSync(join(root, 'second', 'node'), '#!/bin/sh\necho v26.13.0\n');
    chmodSync(join(root, 'second', 'node'), 0o755);
    const env = {
      PATH: `${join(root, 'first')}:${join(root, 'second')}`,
      MISE_DATA_DIR: join(root, 'mise'),
    };
    await expect(resolveNode(env, [], { spec: '26.13.0', source: '.nvmrc' })).resolves.toEqual({
      kind: 'default',
    });
  });
});
