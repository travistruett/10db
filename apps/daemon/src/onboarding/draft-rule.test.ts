import { describe, expect, it } from 'vitest';
import { composeFact } from './compose-facts';
import { draftProjectFile } from './draft-rule';
import type { RepoFacts } from './repo-facts';

const guard = (copyAware: boolean, mentionsCompose: boolean) => ({
  copyAware,
  unread: false,
  mentionsCompose,
  names: [],
  copyNamed: copyAware,
  copyProject: false,
  read: '',
});

const NOTHING: RepoFacts = {
  packageManager: null,
  web: [],
  compose: [],
  unreadCompose: [],
  composeFileSet: false,
  makeTargets: [],
  makeVariants: [],
  startGuard: () => guard(false, false),
  composeNames: [],
  readFiles: [],
  scripts: {},
  procfile: [],
  devcontainer: null,
  file: null,
  settings: {
    appStartCommand: null,
    devLoginCommand: null,
    copyTeardownCommand: null,
    copiesRunApp: false,
  },
  pages: { count: 0, labels: [] },
};
const facts = (over: Partial<RepoFacts>): RepoFacts => ({ ...NOTHING, ...over });

const VITE = {
  dir: 'apps/web',
  framework: 'vite',
  serve: 'pnpm --dir apps/web exec vite --port $PORT --strictPort --host 127.0.0.1',
};
const stack = (name: string | null) => ({
  file: 'docker-compose.yml',
  name,
  services: [
    { name: 'proxy', ports: [8800] },
    { name: 'worker', ports: [] },
    { name: 'mailpit', ports: [] },
  ],
  sharedVolumes: [],
  deletableVolumes: [],
  copyVolumes: [],
});

describe('draftProjectFile', () => {
  it('drafts a Makefile project from its targets, and a Vite app from its serve command', () => {
    const draft = draftProjectFile(
      facts({ makeTargets: ['up', 'dev-login', 'copy-teardown', 'test'] }),
    );
    expect(draft.actions).toEqual({
      app: { name: 'Start the app', command: 'make up' },
      signIn: { name: 'Sign in', command: 'make dev-login' },
      teardown: { name: 'Remove the copy', command: 'make copy-teardown' },
    });
    expect(draft).toMatchObject({
      fromFile: false,
      noApp: false,
      fixedComposeName: null,
      variant: null,
    });
    expect(draft.facts.map((f) => f.line)).toContain(
      'Makefile has `up`, `dev-login` and `copy-teardown`',
    );

    const vite = draftProjectFile(facts({ web: [VITE], pages: { count: 3, labels: [] } }));
    expect(vite.actions.app).toEqual({
      name: 'Start the app',
      command: VITE.serve,
      url: 'http://localhost:${PORT}',
    });
    expect(vite.facts[0]?.line).toBe('Vite app in `apps/web`, 3 pages');
    expect(vite.reads).toContain('apps/web/package.json');
  });

  it("reads Ampsio's shape: a copy-aware start, no fixed name, an EXTRAS variant", () => {
    const draft = draftProjectFile(
      facts({
        makeTargets: ['up', 'dev-login', 'copy-teardown'],
        compose: [stack('amps')],
        makeVariants: [{ target: 'up', variable: 'EXTRAS', adds: ['mailpit', 'worker'] }],
        composeNames: ['amps'],
        startGuard: () => guard(true, true),
      }),
    );
    expect(draft.fixedComposeName).toBeNull();
    expect(draft.variant).toEqual({
      command: 'make up EXTRAS=1',
      variable: 'EXTRAS',
      adds: ['mailpit', 'worker'],
    });
    expect(draft.actions.app?.command).toBe('make up');
    expect(draft.facts.map((f) => f.line)).toContain(
      'Plain `make up` leaves out mailpit and worker; `make up EXTRAS=1` starts them',
    );
  });

  it('names a compose stack whose start does not give a copy its own name', () => {
    const draft = draftProjectFile(
      facts({
        makeTargets: ['up'],
        compose: [{ ...stack('shop'), sharedVolumes: ['shop-data'] }],
        composeNames: ['shop'],
        startGuard: () => guard(false, true),
      }),
    );
    expect(draft.fixedComposeName).toBe('shop');
    expect(draft.facts.map((f) => f.line)).toEqual(
      expect.arrayContaining([
        'Copies share volumes `shop-data`: compose keeps them outside any copy',
        "The compose file names its stack `shop` and the start command doesn't give a copy its own",
      ]),
    );
    // A project name of its own in the recipe is as good as 10db's variables.
    expect(
      draftProjectFile(
        facts({
          makeTargets: ['up'],
          compose: [stack('shop')],
          composeNames: ['shop'],
          startGuard: () => guard(true, true),
        }),
      ).fixedComposeName,
    ).toBeNull();
    // A stack with no start of its own stays a stack: never a framework serve command.
    const bare = draftProjectFile(
      facts({ compose: [stack('shop')], composeNames: ['shop'], web: [VITE] }),
    );
    expect(bare.actions.app).toBeUndefined();
    expect(bare).toMatchObject({ noApp: false, fixedComposeName: 'shop' });
  });

  it('uses the repository file and fills what it leaves out from Settings', () => {
    const draft = draftProjectFile(
      facts({
        file: {
          actions: { app: { name: 'Run it', command: 'make serve' } },
          copy: null,
          problem: null,
          from: 'base',
          proposal: null,
          provedAt: null,
        },
        makeTargets: ['up'],
        settings: {
          appStartCommand: null,
          devLoginCommand: 'make login',
          copyTeardownCommand: null,
          copiesRunApp: false,
        },
      }),
    );
    // Settings filled the sign-in, so the draft is more than the file and Commit has something to add.
    expect(draft.fromFile).toBe(false);
    expect(
      draftProjectFile(
        facts({
          file: {
            actions: { app: { name: 'Run it', command: 'make serve' } },
            copy: null,
            problem: null,
            from: 'base',
            proposal: null,
            provedAt: null,
          },
        }),
      ).fromFile,
    ).toBe(true);
    expect(draft.actions.app).toEqual({ name: 'Run it', command: 'make serve' });
    expect(draft.actions.signIn?.command).toBe('make login');

    // A file 10db can't read falls back to Settings, and the problem is a fact.
    const unusable = draftProjectFile(
      facts({
        file: {
          actions: {},
          copy: null,
          problem: 'It is not valid JSON.',
          from: 'base',
          proposal: null,
          provedAt: null,
        },
        settings: {
          appStartCommand: 'make dev',
          devLoginCommand: null,
          copyTeardownCommand: null,
          copiesRunApp: false,
        },
      }),
    );
    expect(unusable.fromFile).toBe(false);
    expect(unusable.actions.app?.command).toBe('make dev');
    expect(unusable.facts.map((f) => f.line).join('\n')).toContain('It is not valid JSON.');
  });

  it('finds no app in a library with no web package, stack, target or Procfile', () => {
    const draft = draftProjectFile(
      facts({ scripts: { build: 'tsc', test: 'vitest' }, packageManager: 'pnpm' }),
    );
    expect(draft).toMatchObject({ noApp: true, actions: {} });
  });
});

describe('composeFact', () => {
  it('reads a published port whose variable carries a default', () => {
    const fact = composeFact('services:\n  web:\n    ports: ["${PORT:-8080}:80"]\n');
    expect(fact?.services[0]?.ports).toEqual([8080]);
  });
});
