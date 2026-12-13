import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { httpApi, runCommand, type CommandDeps } from './index';

const ID = mintId('Project');
const OTHER = mintId('Project');
const PRIVATE = 'PRIVATE-xyz';

const row = {
  id: ID,
  name: 'widgets',
  repoPath: `/${PRIVATE}`,
  appUrl: null,
  appStartCommand: PRIVATE,
  devLoginCommand: PRIVATE,
  copyTeardownCommand: null,
  copiesRunApp: false,
};
/** A second project whose private name and settings must never show up. */
const other = { ...row, id: OTHER, name: `other ${PRIVATE}` };

const USAGE = 'usage: project <projectId|name> [--app]';
const UNREADABLE = 'The 10db app answered this project in a form this skill does not read.';
const NONE = 'No project has that ID or name. Run context to list them.';

/** Runs `project` against an app that answers `status` and `body`; what it asked for, printed and refused. */
async function run(args: string[], status: number, body: string) {
  const lines: string[] = [];
  const asked: string[] = [];
  const deps: CommandDeps = {
    // The network is the boundary: a fake fetch stands in for the app.
    api: httpApi({ base: 'http://127.0.0.1:1', token: 't' }, null, (url, init) => {
      asked.push(`${init?.method ?? ''} ${url instanceof Request ? url.url : url.toString()}`);
      return Promise.resolve(new Response(body, { status }));
    }),
    out: (line) => lines.push(line),
    cwd: '/',
    git: () => null,
    readFile: () => '',
    realpath: (path) => path,
    fileSize: () => 0,
  };
  let error: string | null = null;
  try {
    await runCommand(['project', ...args], deps);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  return { error, out: lines.join('\n'), asked };
}

interface Refusal {
  name: string;
  error: string;
  args?: string[];
  status?: number;
  body?: unknown;
}

describe('project, with and without --app', () => {
  // Value: protects=a mistyped line reads nothing, and the app view prints one project's settings only when
  // they are all readable, refusing in fixed words; fails_when=an unknown flag or extra word is dropped and the
  // default settings print, a missing or malformed setting reads as off, a duplicate ID or name picks a row, or
  // an app view refusal carries another project, a command, a path or a server body; why_new=parser at the
  // skill's boundary (core); no_claim=what a readable row's view says (agent-skill-app.test.ts covers that).
  const rows: Refusal[] = [
    { name: 'a misspelled flag after the target', args: ['widgets', '--ap'], error: USAGE },
    { name: 'a misspelled flag before the target', args: ['--ap', 'widgets'], error: USAGE },
    { name: 'a one-dash flag after the target', args: ['widgets', '-app'], error: USAGE },
    { name: 'an extra word with no flag', args: ['widgets', PRIVATE], error: USAGE },
    { name: 'a flag alone', args: ['--json'], error: USAGE },
    { name: 'a one-dash flag as the target', args: ['-app', '--app'], error: USAGE },
    { name: 'no target', args: ['--app'], error: USAGE },
    { name: 'an empty target', args: ['', '--app'], error: USAGE },
    { name: 'a repeated flag', args: ['widgets', '--app', '--app'], error: USAGE },
    { name: 'another flag', args: ['widgets', '--app', '--json'], error: USAGE },
    { name: 'a second target', args: ['widgets', PRIVATE, '--app'], error: USAGE },
    { name: 'a flag as the target', args: ['--json', '--app'], error: USAGE },
    { name: 'an unknown name', args: [PRIVATE, '--app'], error: NONE },
    { name: 'an unknown ID', args: [mintId('Project'), '--app'], error: NONE },
    {
      name: 'a name two projects share',
      body: [row, { ...other, name: 'widgets' }],
      error: 'More than one project has that name. Give the ID, as context lists it.',
    },
    { name: 'one ID on two rows', body: [row, { ...other, id: ID }], error: UNREADABLE },
    { name: 'a row with no ID', body: [row, { name: PRIVATE }], error: UNREADABLE },
    ...['appUrl', 'appStartCommand', 'devLoginCommand', 'copyTeardownCommand', 'copiesRunApp'].map(
      (key) => ({
        name: `no ${key}`,
        body: [{ ...row, [key]: undefined }, other],
        error: UNREADABLE,
      }),
    ),
    {
      name: 'a switch that is not one',
      body: [{ ...row, copiesRunApp: PRIVATE }],
      error: UNREADABLE,
    },
    {
      name: 'an address off this Mac',
      body: [{ ...row, appUrl: `https://${PRIVATE}.example.com` }],
      error: UNREADABLE,
    },
    {
      name: 'a repo file with no profile said',
      body: [{ ...row, repoFile: {} }],
      error: UNREADABLE,
    },
    {
      name: 'a profile it cannot read',
      body: [{ ...row, repoFile: { copy: { compose: PRIVATE } } }],
      error: UNREADABLE,
    },
    { name: 'a body that is not JSON', body: undefined, error: UNREADABLE },
    {
      name: 'a refused token',
      status: 401,
      error: '10db refused the token (401). Restart the app or rerun.',
    },
    {
      name: 'a failing app',
      status: 500,
      error: 'The 10db app could not answer the project read.',
    },
  ];

  it.each(rows)('refuses $name', async (given) => {
    const { args = ['widgets', '--app'], status = 200, error } = given;
    const body = 'body' in given ? given.body : [row, other];
    const ran = await run(args, status, body === undefined ? PRIVATE : JSON.stringify(body));
    expect(ran.error).toBe(error);
    expect(ran.out).toBe('');
    // A bad command line is refused before the app is asked; every other refusal takes the one read.
    expect(ran.asked).toEqual(error === USAGE ? [] : ['GET http://127.0.0.1:1/projects']);
  });
});
