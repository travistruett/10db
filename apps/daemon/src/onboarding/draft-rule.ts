import type {
  CopyProfile,
  OnboardingFact,
  ProjectFileActions,
  StartVariant,
} from '@10db/contracts';
import { CONVENTIONAL_NAMES } from '../folders';
import { maskedProse } from '../pictures';
import { Framework } from '../preview';
import type { RepoFacts } from './repo-facts';

// The 10db.json Notice drafts from what it read, and the lines it says about it. Pure: no model, no reads.

export interface Draft {
  readonly actions: ProjectFileActions;
  /** The base file's compose profile, kept as it is: Notice drafts none. */
  readonly profile: CopyProfile | null;
  readonly facts: readonly OnboardingFact[];
  readonly variant: StartVariant | null;
  readonly fixedComposeName: string | null;
  /** What of the builder's own stack the copy's teardown may delete: a volume's name, or a stack's volumes. */
  readonly lostVolumes: string | null;
  /** Paths whose change on base re-proves a committed setup. */
  readonly reads: readonly string[];
  /** True when the base's own 10db.json is the draft, unchanged. */
  readonly fromFile: boolean;
  /** Nothing here serves pages: no file, Settings start, web package, compose port, target or Procfile web. */
  readonly noApp: boolean;
}

const COPY_URL = 'http://localhost:${PORT}';

const FRAMEWORK_NAMES: Readonly<Record<string, string>> = {
  [Framework.Vite]: 'Vite',
  [Framework.Next]: 'Next.js',
  [Framework.Astro]: 'Astro',
  [Framework.Nuxt]: 'Nuxt',
  [Framework.Webpack]: 'webpack',
  [Framework.ReactScripts]: 'Create React App',
};

const code = (text: string): string => `\`${text}\``;
const list = (items: readonly string[]): string =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`;
const fact = (line: string, paths: readonly string[] = []): OnboardingFact => ({
  line: line.slice(0, 300),
  paths: [...paths],
});
const plural = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/** Each action a source names, as an action of the file. */
function actionsOf(commands: {
  readonly app: string | null;
  readonly signIn: string | null;
  readonly teardown: string | null;
}): ProjectFileActions {
  return {
    ...(commands.app === null ? {} : { app: { name: 'Start the app', command: commands.app } }),
    ...(commands.signIn === null ? {} : { signIn: { name: 'Sign in', command: commands.signIn } }),
    ...(commands.teardown === null
      ? {}
      : { teardown: { name: 'Remove the copy', command: commands.teardown } }),
  };
}

/** The Makefile targets and package scripts the repository names for the three commands. */
function conventional(facts: RepoFacts): ProjectFileActions {
  const named = (
    names: (typeof CONVENTIONAL_NAMES)[keyof typeof CONVENTIONAL_NAMES],
  ): string | null => {
    const target = names.targets.find((name) => facts.makeTargets.includes(name));
    if (target !== undefined) return `make ${target}`;
    const script = names.scripts.find((name) => Object.hasOwn(facts.scripts, name));
    // Always `run`: `pnpm up` and `yarn up` are the managers' own upgrade commands.
    return script === undefined ? null : `${facts.packageManager ?? 'npm'} run ${script}`;
  };
  return actionsOf({
    app: named(CONVENTIONAL_NAMES.appStartCommand),
    signIn: named(CONVENTIONAL_NAMES.devLoginCommand),
    teardown: named(CONVENTIONAL_NAMES.copyTeardownCommand),
  });
}

/** The compose stack's services that publish a port a browser could reach; empty when none do. */
function publishing(facts: RepoFacts): readonly string[] {
  return facts.compose.flatMap((c) =>
    c.services.filter((s) => s.ports.length > 0).map((s) => s.name),
  );
}

/** The app command a repository with no named start gets: a framework's serve command, else a Procfile's web. */
function served(facts: RepoFacts): ProjectFileActions['app'] {
  const web = facts.web.find((w) => w.serve !== null);
  if (web?.serve != null) return { name: 'Start the app', command: web.serve, url: COPY_URL };
  const procfile = facts.procfile.find((p) => p.name === 'web');
  return procfile === undefined
    ? undefined
    : { name: 'Start the app', command: procfile.command, url: COPY_URL };
}

/**
 * The draft file, in this order: the repository's own file, what Settings holds, the conventional make
 * targets and package scripts, then a start of the app itself (a framework's serve command, a Procfile's
 * web line). A stack in compose is not started by a command Notice makes up, since a copy needs its own project
 * name and port: with one and no start of its own, the draft names no app and says why.
 */
export function draftProjectFile(facts: RepoFacts): Draft {
  const file = facts.file !== null && facts.file.problem === null ? facts.file : null;
  const fromSettings = actionsOf({
    app: facts.settings.appStartCommand,
    signIn: facts.settings.devLoginCommand,
    teardown: facts.settings.copyTeardownCommand,
  });
  const named = conventional(facts);
  const stack = publishing(facts);
  const own: ProjectFileActions = {
    ...named,
    ...fromSettings,
    ...(file?.actions ?? {}),
  };
  const stackOnly = own.app === undefined && stack.length > 0;
  const framework =
    own.app === undefined && !stackOnly ? facts.web.find((w) => w.serve !== null) : undefined;
  const app = own.app ?? (stackOnly ? undefined : served(facts));
  const actions: ProjectFileActions = { ...own, ...(app === undefined ? {} : { app }) };
  // The base's own file is the draft only when nothing from Settings or the repository was added to it.
  const profile = file?.copy ?? null;
  const fromFile =
    file !== null &&
    (Object.keys(file.actions).length > 0 || profile !== null) &&
    Object.keys(actions).every((key) => key in file.actions);

  const start = actions.app?.command ?? null;
  const guard = start === null ? null : facts.startGuard(start);
  const names = [...facts.composeNames];
  // Fails closed. A name the start pins (`-p shop`, COMPOSE_PROJECT_NAME) fixes the stack whatever the recipe
  // branches on. Otherwise a stack name is fixed unless the start was read and branches on a copy's variable; a
  // start read whole that never mentions compose can't be starting the stack, and nor can a framework's serve.
  // A profile gives each copy its own stack name, whatever the compose file names.
  const fixedComposeName =
    profile !== null
      ? null
      : guard !== null &&
          guard.names.length > 0 &&
          (names.length > 0 || guard.mentionsCompose || guard.unread)
        ? (names[0] ?? guard.names[0] ?? null)
        : names.length === 0
          ? null
          : stackOnly
            ? (names[0] ?? null)
            : guard === null || framework !== undefined
              ? null
              : !guard.copyAware && (guard.unread || guard.mentionsCompose)
                ? (names[0] ?? null)
                : null;

  // A copy's teardown may delete data of the builder's own stack two ways. A volume with a fixed name is one volume
  // for both, which removing the copy's stack with its volumes deletes; and a teardown that names no stack of the
  // copy's removes the builder's. The second is said only of a teardown read whole.
  const teardown = profile === null ? actions.teardown?.command : profile.teardown.command;
  const torn = teardown === undefined ? null : facts.startGuard(teardown);
  const tornStack =
    torn !== null && torn.mentionsCompose && !torn.unread && !torn.copyAware
      ? (torn.names[0] ?? names[0])
      : undefined;
  const lostVolumes =
    torn === null || !torn.removesVolumes
      ? null
      : (facts.deletableVolumes[0]?.name ??
        (tornStack === undefined ? null : `${tornStack}'s volumes`));

  const makeTarget = start === null ? null : /^make\s+(\S+)/.exec(start)?.[1];
  const found = facts.makeVariants.find((v) => v.target === makeTarget);
  const variant: StartVariant | null =
    found === undefined
      ? null
      : {
          command: `make ${found.target} ${found.variable}=1`,
          variable: found.variable,
          adds: [...found.adds],
        };

  const noApp = actions.app === undefined && !stackOnly && profile === null;
  return {
    actions,
    profile,
    facts: factLines(facts, {
      actions,
      fromFile,
      fileProblem: facts.file?.problem ?? null,
      stack,
      stackOnly,
      variant,
      fixedComposeName,
      lostVolumes,
    }),
    variant,
    fixedComposeName,
    lostVolumes,
    reads: readsOf(facts),
    fromFile,
    noApp,
  };
}

function readsOf(facts: RepoFacts): string[] {
  return [
    '10db.json',
    ...facts.readFiles,
    ...(Object.keys(facts.scripts).length > 0 ? ['package.json'] : []),
    ...facts.web.map((w) => (w.dir === '' ? 'package.json' : `${w.dir}/package.json`)),
    ...(facts.procfile.length > 0 ? ['Procfile'] : []),
  ].filter((path, at, all) => all.indexOf(path) === at);
}

function factLines(
  facts: RepoFacts,
  draft: {
    readonly actions: ProjectFileActions;
    readonly fromFile: boolean;
    readonly fileProblem: string | null;
    readonly stack: readonly string[];
    readonly stackOnly: boolean;
    readonly variant: StartVariant | null;
    readonly fixedComposeName: string | null;
    readonly lostVolumes: string | null;
  },
): OnboardingFact[] {
  const lines: OnboardingFact[] = [];
  const pages = facts.pages.count > 0 ? `, ${plural(facts.pages.count, 'page', 'pages')}` : '';
  for (const web of facts.web) {
    const where = web.dir === '' ? 'the repository root' : code(web.dir);
    const name = FRAMEWORK_NAMES[web.framework] ?? web.framework;
    lines.push(
      fact(`${name} app in ${where}${web === facts.web[0] ? pages : ''}`, [
        web.dir === '' ? 'package.json' : `${web.dir}/package.json`,
      ]),
    );
  }
  for (const compose of facts.compose) {
    const ports = [...new Set(compose.services.flatMap((s) => s.ports))];
    lines.push(
      fact(
        `Compose stack in ${code(compose.file)}, ${plural(compose.services.length, 'service', 'services')}${
          ports.length > 0 ? `, publishing ${list(ports.map(String))}` : ''
        }`,
        [compose.file],
      ),
    );
  }
  const targets = ['up', 'dev-up', 'dev-login', 'copy-teardown'].filter((t) =>
    facts.makeTargets.includes(t),
  );
  if (targets.length > 0) lines.push(fact(`Makefile has ${list(targets.map(code))}`, ['Makefile']));
  else if (facts.makeTargets.length > 0)
    lines.push(
      fact(`Makefile has ${plural(facts.makeTargets.length, 'target', 'targets')}, none a start`, [
        'Makefile',
      ]),
    );
  const web = facts.procfile.find((p) => p.name === 'web');
  if (web !== undefined)
    lines.push(
      fact(
        `Procfile starts web with ${code(maskedProse(web.command.replace(/^(?:\w+=\S*\s+)+/, '')))}`,
        ['Procfile'],
      ),
    );
  if (facts.devcontainer !== null && facts.devcontainer.forwardPorts.length > 0)
    lines.push(
      fact(`The dev container forwards ${list(facts.devcontainer.forwardPorts.map(String))}`, [
        '.devcontainer/devcontainer.json',
      ]),
    );
  if (draft.stackOnly)
    lines.push(
      fact(
        `Nothing here starts the stack for a copy: a copy needs its own project name and port, which the start command or 10db.json's copy profile must give`,
      ),
    );
  if (draft.variant !== null) {
    const start = draft.variant.command.replace(` ${draft.variant.variable}=1`, '');
    lines.push(
      fact(
        `Plain ${code(start)} leaves out ${list(draft.variant.adds)}; ${code(draft.variant.command)} starts them`,
        ['Makefile'],
      ),
    );
  }
  const shared = facts.compose.flatMap((c) => c.sharedVolumes);
  if (shared.length > 0)
    lines.push(
      fact(
        `Copies share volumes ${list(shared.slice(0, 6).map(code))}: compose keeps them outside any copy`,
        facts.compose.filter((c) => c.sharedVolumes.length > 0).map((c) => c.file),
      ),
    );
  if (draft.lostVolumes !== null)
    lines.push(
      fact(
        `The copy's teardown may delete ${draft.lostVolumes}, which your own stack uses too`,
        facts.compose.map((c) => c.file),
      ),
    );
  if (draft.fixedComposeName !== null && !draft.stackOnly)
    lines.push(
      fact(
        `The compose file names its stack ${code(draft.fixedComposeName)} and the start command doesn't give a copy its own`,
        facts.compose.filter((c) => c.name !== null).map((c) => c.file),
      ),
    );
  if (draft.fileProblem !== null)
    lines.push(
      fact(
        `10db.json can't be used (${draft.fileProblem}); drafted from the repository and Settings instead`,
        ['10db.json'],
      ),
    );
  else if (draft.fromFile) {
    const named = list([
      ...(draft.actions.app === undefined ? [] : ['the app']),
      ...(draft.actions.signIn === undefined ? [] : ['sign-in']),
      ...(draft.actions.teardown === undefined ? [] : ['teardown']),
    ]);
    lines.push(fact(`${code('10db.json')} names ${named}`, ['10db.json']));
  } else lines.push(fact(`No ${code('10db.json')} yet: drafted one from the above`));
  return lines;
}
