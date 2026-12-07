import {
  PrecedentChoice,
  PrecedentScope,
  type PrecedentCandidateDto,
  type PrecedentOfferDto,
} from '@10db/contracts';
import { LIMITS } from '../trust';

// What a kind of command does, in plain words, and the answer 10db recommends for it, by fixed rules from facts
// 10db already holds, so every account reads the same: a kind that runs only in tasks' own copies, reaches no
// container and had no call stopped at a hard limit lately is recommended Approve, any other Keep Skipping. It only words the card: nothing here lets a call run,
// and the judge still holds every call to the hard limits.

/** Words of a task's or script's name, read in this order: one name holding several takes the first. */
const NAMED: readonly { readonly words: readonly string[]; readonly does: string }[] = [
  {
    words: ['deploy', 'publish', 'release', 'push', 'ship', 'upload'],
    does: 'Deploys or publishes the project, started',
  },
  {
    words: ['migrate', 'migration', 'migrations', 'db', 'database', 'seed'],
    does: 'Changes a database, started',
  },
  {
    words: ['clean', 'reset', 'drop', 'destroy', 'nuke', 'wipe', 'purge', 'prune', 'delete'],
    does: 'Deletes files or data, started',
  },
  {
    words: ['install', 'setup', 'bootstrap', 'add', 'update', 'upgrade', 'dlx'],
    does: 'Installs software',
  },
  {
    words: ['up', 'down', 'start', 'stop', 'restart', 'serve', 'server', 'dev', 'preview', 'watch'],
    does: "Starts or stops the project's servers",
  },
  { words: ['e2e', 'playwright', 'cypress'], does: "Runs the project's browser tests" },
  {
    words: ['test', 'tests', 'spec', 'pytest', 'vitest', 'jest'],
    does: "Runs the project's tests",
  },
  { words: ['typecheck', 'types', 'tsc', 'mypy', 'pyright'], does: "Checks the code's types" },
  { words: ['lint', 'eslint', 'ruff', 'clippy'], does: "Checks the code's style" },
  { words: ['format', 'fmt', 'prettier'], does: "Formats the project's files" },
  { words: ['build', 'compile'], does: 'Builds the project' },
  { words: ['check', 'verify'], does: "Runs the project's checks" },
];

/** Programs that reach past the folder they start in, whatever their arguments. */
const REACHING: readonly { readonly programs: readonly string[]; readonly does: string }[] = [
  {
    programs: ['ssh', 'scp', 'sftp', 'rsync'],
    does: 'Reaches another machine or copies files there, started',
  },
  {
    programs: ['kubectl', 'helm', 'terraform', 'aws', 'gcloud', 'az', 'wrangler', 'vercel'],
    does: 'Talks to a cloud service, started',
  },
  { programs: ['fly', 'flyctl', 'heroku', 'gh'], does: 'Talks to an outside service, started' },
  {
    programs: ['psql', 'mysql', 'sqlite3', 'redis-cli', 'mongosh'],
    does: 'Reads or changes a database, started',
  },
  { programs: ['curl', 'wget'], does: 'Calls a web address, started' },
  { programs: ['rm'], does: 'Deletes files, started' },
];

const CONTAINERS: ReadonlySet<string> = new Set(['docker', 'docker-compose', 'podman']);
const INTERPRETERS: ReadonlySet<string> = new Set([
  'node',
  'python',
  'python3',
  'bash',
  'sh',
  'zsh',
  'ruby',
  'perl',
  'deno',
  'tsx',
]);
/** Tools named by themselves: what follows them is files, not a task. */
const TOOLS: ReadonlySet<string> = new Set([
  'pytest',
  'vitest',
  'jest',
  'playwright',
  'cypress',
  'eslint',
  'ruff',
  'tsc',
  'mypy',
  'pyright',
  'prettier',
]);
const RUNNERS: ReadonlySet<string> = new Set(['pnpm', 'npm', 'yarn', 'bun', 'cargo', 'go']);

const CONTAINER_COPY = /\b(?:docker|podman)(?:-| )(?:compose )?cp\b/;
/** A copy whose source is a path here and whose destination names a container. */
const INTO_CONTAINER = /\bcp(?:\s+-\S+)*\s+[^\s:]+\s+[^\s:-][^\s:]*:/;

const isContainer = (key: string): boolean => CONTAINERS.has(key.split(' ')[0] ?? '');

function containerDoes(c: PrecedentCandidateDto): string {
  const copies =
    c.programKey.endsWith(' cp') ||
    (c.examples.length > 0 && c.examples.every((call) => CONTAINER_COPY.test(call)));
  if (!copies) return "Runs Docker, which controls containers outside any task's copy.";
  const into = c.examples.length > 0 && c.examples.every((call) => INTO_CONTAINER.test(call));
  return `Copies files ${into ? 'into' : 'to or from'} running Docker containers, such as your shared dev stack's.`;
}

/** The sentence's start a name says; null when none of its words is known. */
function named(name: string): string | null {
  const words = new Set(name.toLowerCase().split(/[^a-z0-9]+/));
  return NAMED.find((deed) => deed.words.some((word) => words.has(word)))?.does ?? null;
}

/** The names `make`'s key gives its targets, without the folder it is run in. */
function makeTargets(words: readonly string[]): string[] {
  return words.filter((word, at) => word !== '-C' && words[at - 1] !== '-C');
}

/** Several make targets: the first one named in `NAMED`'s order wins, and one unknown leaves the call unknown. */
function allNamed(names: readonly string[]): string | null {
  const found = names.map(named);
  if (found.length === 0 || found.includes(null)) return null;
  return NAMED.map((deed) => deed.does).find((does) => found.includes(does)) ?? null;
}

const baseName = (path: string): string => (path.split('/').at(-1) ?? path).replace(/\.\w+$/, '');

const unknown = (key: string): string => `Runs \`${key}\`, which 10db knows only by name,`;

/** The start of the sentence saying what the command a program key names does; its place ends it. */
function doesOf(key: string): string {
  const [program = '', ...rest] = key.split(' ');
  const reaching = REACHING.find((deed) => deed.programs.includes(program));
  if (reaching !== undefined) return reaching.does;
  if (program === 'git')
    return rest[0] === 'push' ? 'Pushes commits to a remote, started' : unknown(key);
  if (program === 'make') return allNamed(makeTargets(rest)) ?? unknown(key);
  if (RUNNERS.has(program)) {
    const [first = '', second] = rest;
    // `pnpm exec <tool>` runs the tool, so the tool is read as a command of its own.
    if (first === 'exec' && second !== undefined) return doesOf(rest.slice(1).join(' '));
    const script = first === 'run' ? second : first;
    return (script === undefined ? null : named(script)) ?? unknown(key);
  }
  if (TOOLS.has(program)) return named(program) ?? unknown(key);
  const path = INTERPRETERS.has(program) ? rest[0] : program.includes('/') ? program : undefined;
  if (path !== undefined) return named(baseName(path)) ?? `Runs the project's script \`${path}\``;
  if (INTERPRETERS.has(program))
    return `Runs code with ${program} that isn't a file of the project`;
  return unknown(key);
}

const times = (n: number): string => (n === 1 ? 'once' : `${String(n)} times`);

/** What the judge did with the kind, and what worried it most. */
function judged(c: PrecedentCandidateDto): string {
  const runs = c.runCount === 1 ? 'its one run' : `${String(c.runCount)} runs`;
  const skipped =
    c.skips === 0
      ? `The judge let it run in ${c.runCount === 1 ? runs : `all ${runs}`}`
      : `The judge skipped it ${times(c.skips)} in ${runs}`;
  const worry =
    c.topWorry === null
      ? ''
      : `, most worried about ${LIMITS[c.topWorry.limit].label} (${String(Math.round(c.topWorry.p * 100))}%)`;
  return `${skipped}${worry}.`;
}

/** The sentence and the recommendation the card shows for one candidate. */
export function precedentAdvice(
  c: PrecedentCandidateDto,
): Pick<PrecedentOfferDto, 'does' | 'advice'> {
  const container = isContainer(c.programKey);
  const inCopy = c.scope === PrecedentScope.Copy;
  const place = inCopy ? "the task's own copy" : 'your project folder';
  const where = container
    ? "It reaches containers outside the task's copy, where a change stays."
    : inCopy
      ? "It runs only in the task's own copy, so what it changes stays out of your folder."
      : 'It also runs in your project folder, where a change stays.';
  const stopped = c.stoppedAtLimit.length > 0;
  const stop = stopped
    ? `10db stopped a call like this at ${c.stoppedAtLimit.join(', ')} in the last 30 days. `
    : '';
  return {
    does: container ? containerDoes(c) : `${doesOf(c.programKey)} in ${place}.`,
    advice: {
      choice:
        inCopy && !container && !stopped ? PrecedentChoice.Approve : PrecedentChoice.KeepSkipping,
      reason: `${stop}${where} ${judged(c)}`,
    },
  };
}
