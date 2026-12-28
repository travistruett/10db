// @vitest-environment node
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FactoryConnectionError, readFactoryConnection } from './factory-connection';

const TOKEN = 'factory-token-0123456789abcdefghijklmnopqrstu';

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), '10db-factory-'));
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

const runtimeInfo = (port: number): string =>
  JSON.stringify({ pid: 4242, port, protocolVersion: 1, startedAt: '2026-10-29T10:00:00.000Z' });

describe('readFactoryConnection', () => {
  it('reads the port the running daemon announced and its UI token', () => {
    writeFileSync(join(dataDir, 'daemon.json'), runtimeInfo(53117));
    writeFileSync(join(dataDir, 'ui-token'), `${TOKEN}\n`);
    expect(readFactoryConnection(dataDir)).toEqual({
      url: 'http://127.0.0.1:53117',
      token: TOKEN,
    });
  });

  it.each([
    { name: 'no daemon.json', info: null, token: TOKEN, problem: /isn't running/ },
    {
      name: 'a daemon.json that is not JSON',
      info: '{ nope',
      token: TOKEN,
      problem: /daemon\.json/,
    },
    {
      name: 'a daemon.json with no port',
      info: JSON.stringify({ pid: 1 }),
      token: TOKEN,
      problem: /daemon\.json/,
    },
    {
      name: 'a port out of range',
      info: runtimeInfo(70000),
      token: TOKEN,
      problem: /daemon\.json/,
    },
    { name: 'no ui-token', info: runtimeInfo(53117), token: null, problem: /ui-token/ },
    { name: 'an empty ui-token', info: runtimeInfo(53117), token: ' \n', problem: /ui-token/ },
  ])('refuses $name with a FactoryConnectionError', ({ info, token, problem }) => {
    if (info !== null) writeFileSync(join(dataDir, 'daemon.json'), info);
    if (token !== null) writeFileSync(join(dataDir, 'ui-token'), token);
    expect(() => readFactoryConnection(dataDir)).toThrow(FactoryConnectionError);
    expect(() => readFactoryConnection(dataDir)).toThrow(problem);
    expect(() => readFactoryConnection(dataDir)).not.toThrow(TOKEN);
  });

  it.each([
    {
      name: 'a daemon.json that is a directory',
      arrange: () => {
        mkdirSync(join(dataDir, 'daemon.json'));
        writeFileSync(join(dataDir, 'ui-token'), TOKEN);
      },
      problem: /Could not read .*daemon\.json \(EISDIR\)/,
    },
    {
      name: 'a ui-token that is a directory',
      arrange: () => {
        writeFileSync(join(dataDir, 'daemon.json'), runtimeInfo(53117));
        mkdirSync(join(dataDir, 'ui-token'));
      },
      problem: /Could not read .*ui-token \(EISDIR\)/,
    },
    {
      name: 'a ui-token it may not read',
      arrange: () => {
        writeFileSync(join(dataDir, 'daemon.json'), runtimeInfo(53117));
        writeFileSync(join(dataDir, 'ui-token'), TOKEN);
        chmodSync(join(dataDir, 'ui-token'), 0o000);
      },
      problem: /Could not read .*ui-token \(EACCES\)/,
    },
  ])('turns $name into a FactoryConnectionError', ({ arrange, problem }) => {
    arrange();
    expect(() => readFactoryConnection(dataDir)).toThrow(FactoryConnectionError);
    expect(() => readFactoryConnection(dataDir)).toThrow(problem);
  });
});
