import { describe, expect, it } from 'vitest';
import { draftProjectFile } from './draft-rule';
import type { RepoFacts } from './repo-facts';

const NOTHING: RepoFacts = {
  sha: 'a'.repeat(40),
  packageManager: null,
  web: [],
  compose: [],
  makeTargets: [],
  makeVariants: [],
  startRecipe: (command) => command,
  scripts: {},
  envExample: [],
  procfile: [],
  devcontainer: null,
  readmeRuns: [],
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
  portVariable: true,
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
});

describe('draftProjectFile', () => {
  it('drafts a Makefile project from its conventional targets', () => {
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
  });

  it('drafts a Vite app with a serve command on the copy port', () => {
    const draft = draftProjectFile(facts({ web: [VITE], pages: { count: 3, labels: [] } }));
    expect(draft.actions.app).toEqual({
      name: 'Start the app',
      command: VITE.serve,
      url: 'http://localhost:${PORT}',
    });
    expect(draft.facts[0]?.line).toBe('Vite app in `apps/web`, 3 pages');
    expect(draft.reads).toContain('apps/web/package.json');
  });

  it("reads Ampsio's shape: a copy-aware start, no fixed name, an EXTRAS variant", () => {
    const draft = draftProjectFile(
      facts({
        makeTargets: ['up', 'dev-login', 'copy-teardown'],
        compose: [stack('amps')],
        makeVariants: [{ target: 'up', variable: 'EXTRAS', adds: ['mailpit', 'worker'] }],
        startRecipe: () => 'docker compose up -d\nifneq ($(origin TENDB_COPY_ID),undefined)',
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
        startRecipe: () => 'docker compose up -d',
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
          startRecipe: () => 'docker compose -p shop-$(ID) up -d',
        }),
      ).fixedComposeName,
    ).toBeNull();
  });

  it('keeps a stack with no start of its own as a stack, never a framework serve', () => {
    const draft = draftProjectFile(facts({ compose: [stack('shop')], web: [VITE] }));
    expect(draft.actions.app).toBeUndefined();
    expect(draft).toMatchObject({ noApp: false, fixedComposeName: 'shop' });
  });

  it('uses the repository file as it is and fills what it leaves out from Settings', () => {
    const draft = draftProjectFile(
      facts({
        file: { actions: { app: { name: 'Run it', command: 'make serve' } }, problem: null },
        makeTargets: ['up'],
        settings: {
          appStartCommand: null,
          devLoginCommand: 'make login',
          copyTeardownCommand: null,
          copiesRunApp: false,
        },
      }),
    );
    expect(draft.fromFile).toBe(true);
    expect(draft.actions.app).toEqual({ name: 'Run it', command: 'make serve' });
    expect(draft.actions.signIn?.command).toBe('make login');
  });

  it('falls back to Settings for a file it cannot use and says why', () => {
    const draft = draftProjectFile(
      facts({
        file: { actions: {}, problem: 'It is not valid JSON.' },
        settings: {
          appStartCommand: 'make dev',
          devLoginCommand: null,
          copyTeardownCommand: null,
          copiesRunApp: false,
        },
      }),
    );
    expect(draft.fromFile).toBe(false);
    expect(draft.actions.app?.command).toBe('make dev');
    expect(draft.facts.map((f) => f.line).join('\n')).toContain('It is not valid JSON.');
  });

  it('finds no app in a library with no web package, stack, target or Procfile', () => {
    const draft = draftProjectFile(
      facts({ scripts: { build: 'tsc', test: 'vitest' }, packageManager: 'pnpm' }),
    );
    expect(draft).toMatchObject({ noApp: true, actions: {} });
  });
});
