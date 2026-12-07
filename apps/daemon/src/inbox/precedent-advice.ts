import { PrecedentChoice, PrecedentScope, type PrecedentOfferDto } from '@10db/contracts';
import type { PrecedentCandidate } from '../trust';

// What a kind of command does, in plain words, and the answer 10db recommends for it. Read from the command's
// name, the whole of what 10db read of what it runs and the calls seen, by fixed rules, so every account reads
// the same. It only words the card: nothing here lets a call run. A command it can't place, or one whose reading
// left something unread, is never recommended.

/** What a command is for. */
interface Deed {
  /** The sentence's start; where it runs ends it. */
  readonly does: string;
  /** Why to keep skipping it; null for an everyday check of the project. */
  readonly keep: string | null;
}

/** Words of a task's or script's name, read in this order: one name holding several takes the first. */
const NAMED: readonly (Deed & { readonly words: readonly string[] })[] = [
  {
    words: ['deploy', 'publish', 'release', 'push', 'ship', 'upload'],
    does: 'Deploys or publishes the project, started',
    keep: 'It can change something live.',
  },
  {
    words: ['migrate', 'migration', 'migrations', 'db', 'database', 'seed'],
    does: 'Changes a database, started',
    keep: "A change to its data can't be undone.",
  },
  {
    words: ['clean', 'reset', 'drop', 'destroy', 'nuke', 'wipe', 'purge', 'prune', 'delete'],
    does: 'Deletes files or data, started',
    keep: "A delete can't be undone.",
  },
  {
    words: ['install', 'setup', 'bootstrap', 'add', 'update', 'upgrade', 'dlx'],
    does: 'Installs software',
    keep: 'It downloads and runs code from outside the project.',
  },
  {
    words: ['up', 'down', 'start', 'stop', 'restart', 'serve', 'server', 'dev', 'preview', 'watch'],
    does: "Starts or stops the project's servers",
    keep: '10db cannot tell what those servers reach.',
  },
  { words: ['e2e', 'playwright', 'cypress'], does: "Runs the project's browser tests", keep: null },
  {
    words: ['test', 'tests', 'spec', 'pytest', 'vitest', 'jest'],
    does: "Runs the project's tests",
    keep: null,
  },
  {
    words: ['typecheck', 'types', 'tsc', 'mypy', 'pyright'],
    does: "Checks the code's types",
    keep: null,
  },
  { words: ['lint', 'eslint', 'ruff', 'clippy'], does: "Checks the code's style", keep: null },
  { words: ['format', 'fmt', 'prettier'], does: "Formats the project's files", keep: null },
  { words: ['build', 'compile'], does: 'Builds the project', keep: null },
  { words: ['check', 'verify'], does: "Runs the project's checks", keep: null },
];

/** Programs that reach past the folder they start in, whatever their arguments. */
const REACHING: readonly (Deed & { readonly programs: readonly string[] })[] = [
  {
    programs: ['ssh', 'scp', 'sftp', 'rsync'],
    does: 'Reaches another machine or copies files there, started',
    keep: 'It can reach past your Mac.',
  },
  {
    programs: ['kubectl', 'helm', 'terraform', 'aws', 'gcloud', 'az', 'wrangler', 'vercel'],
    does: 'Talks to a cloud service, started',
    keep: 'It can change something live.',
  },
  {
    programs: ['fly', 'flyctl', 'heroku', 'gh'],
    does: 'Talks to an outside service, started',
    keep: 'It can change something live.',
  },
  {
    programs: ['psql', 'mysql', 'sqlite3', 'redis-cli', 'mongosh'],
    does: 'Reads or changes a database, started',
    keep: "A change to its data can't be undone.",
  },
  {
    programs: ['curl', 'wget'],
    does: 'Calls a web address, started',
    keep: 'It can send data off your Mac.',
  },
  { programs: ['rm'], does: 'Deletes files, started', keep: "A delete can't be undone." },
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

/** What a committed script may hold that takes a check past the project. */
const SCRIPT_REACHES: readonly { readonly pattern: RegExp; readonly keep: string }[] = [
  {
    pattern: /\b(?:docker|podman)\b/i,
    keep: "Its script uses Docker, which is outside the task's copy.",
  },
  {
    pattern: /\b(?:kubectl|helm|terraform|aws|gcloud|wrangler|deploy|publish)\b|\bgit\s+push\b/i,
    keep: 'Its script can change something live.',
  },
  { pattern: /\b(?:ssh|scp|rsync|curl|wget)\b/i, keep: 'Its script reaches over the network.' },
  { pattern: /\b(?:psql|mysql|redis-cli|mongosh)\b/i, keep: 'Its script talks to a database.' },
  {
    pattern: /\brm\s+-\w*r\w*\s+["']?[/~$]/i,
    keep: 'Its script deletes folders that may be outside the project.',
  },
];
/** A call naming a live environment, or a web address that is not this Mac. */
const LIVE_CALL =
  /\b(?:prod|production|staging)\b|\bhttps?:\/\/(?!localhost\b|127\.0\.0\.1|\[::1\])/i;

const CONTAINER_COPY = /\b(?:docker|podman)(?:-| )(?:compose )?cp\b/;
/** A copy whose source is a path here and whose destination names a container. */
const INTO_CONTAINER = /\bcp(?:\s+-\S+)*\s+[^\s:]+\s+[^\s:-][^\s:]*:/;

function containerDeed(c: PrecedentCandidate): string {
  const copies =
    c.programKey.endsWith(' cp') ||
    (c.examples.length > 0 && c.examples.every((call) => CONTAINER_COPY.test(call)));
  if (!copies) return "Runs Docker, which controls containers outside any task's copy.";
  const into = c.examples.length > 0 && c.examples.every((call) => INTO_CONTAINER.test(call));
  return `Copies files ${into ? 'into' : 'to or from'} running Docker containers, such as your shared dev stack's.`;
}

/** The deed a name says; null when none of its words is known. */
function named(name: string): Deed | null {
  const words = new Set(name.toLowerCase().split(/[^a-z0-9]+/));
  return NAMED.find((deed) => deed.words.some((word) => words.has(word))) ?? null;
}

/** The deed of several make targets: a risky one wins, and one unknown leaves the whole call unknown. */
function allNamed(names: readonly string[]): Deed | null {
  const deeds = names.map(named);
  const risky = deeds.find((deed) => deed !== null && deed.keep !== null);
  if (risky !== undefined) return risky;
  return deeds.includes(null) ? null : (deeds[0] ?? null);
}

/** The names `make`'s key gives its targets, without the folder it is run in. */
function makeTargets(words: readonly string[]): string[] {
  return words.filter((word, at) => word !== '-C' && words[at - 1] !== '-C');
}

const baseName = (path: string): string => (path.split('/').at(-1) ?? path).replace(/\.\w+$/, '');

const unknown = (key: string): Deed => ({
  does: `Runs \`${key}\`, which 10db knows only by name,`,
  keep: "10db can't tell what it does.",
});

/** What the command a program key names is for. */
function deedOf(key: string): Deed {
  const [program = '', ...rest] = key.split(' ');
  const reaching = REACHING.find((deed) => deed.programs.includes(program));
  if (reaching !== undefined) return reaching;
  if (program === 'git')
    return rest[0] === 'push'
      ? { does: 'Pushes commits to a remote, started', keep: 'It sends your code off your Mac.' }
      : unknown(key);
  if (program === 'make') return allNamed(makeTargets(rest)) ?? unknown(key);
  if (RUNNERS.has(program)) {
    const [first = '', second] = rest;
    // `pnpm exec <tool>` runs the tool, so the tool is read as a command of its own.
    if (first === 'exec' && second !== undefined) return deedOf(rest.slice(1).join(' '));
    const script = first === 'run' ? second : first;
    return (script === undefined ? null : named(script)) ?? unknown(key);
  }
  if (TOOLS.has(program)) return named(program) ?? unknown(key);
  const path = INTERPRETERS.has(program) ? rest[0] : program.includes('/') ? program : undefined;
  if (path !== undefined)
    return (
      named(baseName(path)) ?? {
        does: `Runs the project's script \`${path}\``,
        keep: "10db can't tell what the script does from its name.",
      }
    );
  if (INTERPRETERS.has(program))
    return {
      does: `Runs code with ${program} that isn't a file of the project`,
      keep: 'It can be different code every time.',
    };
  return unknown(key);
}

/**
 * Why an everyday check still reaches past the project; null when nothing seen says it does. A reading that left
 * something unread is a reason too: what it missed could reach anywhere.
 */
function reachOf(c: PrecedentCandidate): string | null {
  const text = c.reading.text;
  const found =
    text === null ? undefined : SCRIPT_REACHES.find((reach) => reach.pattern.test(text));
  if (found !== undefined) return found.keep;
  if (c.examples.some((call) => LIVE_CALL.test(call)))
    return 'One of its calls names a live system or a web address.';
  return c.reading.complete
    ? null
    : "10db could read only part of what it runs, so it can't tell what the rest does.";
}

/** The sentence and the recommendation the card shows for one candidate. */
export function precedentAdvice(c: PrecedentCandidate): Pick<PrecedentOfferDto, 'does' | 'advice'> {
  const container = CONTAINERS.has(c.programKey.split(' ')[0] ?? '');
  const deed: Deed = container
    ? {
        does: containerDeed(c),
        keep: 'Your own work may be using those containers, and a change there stays.',
      }
    : deedOf(c.programKey);
  const place = c.scope === PrecedentScope.Copy ? "the task's own copy" : 'your project folder';
  const keep =
    c.stoppedAtLimit.length > 0
      ? `10db stopped a call like this at ${c.stoppedAtLimit.join(', ')} in the last 30 days.`
      : (deed.keep ?? reachOf(c));
  return {
    does: container ? deed.does : `${deed.does} in ${place}.`,
    advice:
      keep !== null
        ? { choice: PrecedentChoice.KeepSkipping, reason: keep }
        : {
            choice: PrecedentChoice.Approve,
            reason:
              c.reading.text === null
                ? "An everyday check, going by its name: 10db couldn't read what it runs."
                : 'An everyday check: 10db read all it runs, and nothing there reaches outside the project.',
          },
  };
}
