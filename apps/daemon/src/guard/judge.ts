import { lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import {
  ClaimKind,
  DEPS_HAZARD,
  McpToolName,
  WHOLE_PROJECT_PAGE,
  type AreaDef,
  type HazardDef,
  type JudgeKind,
  type LimitName,
} from '@10db/contracts';
import { isDirectory } from './path-probes';
import { isOwnFile, isOwnToolResult, pathRefusal, type ProtectedPath } from './account-rules';
import { commandForms, runCommandStarts, startsWithWords } from './command-forms';
import { editPathOf, isEditTool } from './edit-path';
import { ghVerdict } from './gh-rules';
import {
  JudgedRule,
  judgedRuleApplies,
  namesGitOrGh,
  namesSudo,
  type JudgedContext,
} from './judged-rules';
import { runsInBackground } from './background-loops';
import { isHereString, SHELL_C_FLAG, SHELLS, shellScripts } from './shell-scripts';
import { executableTails, FEEDERS } from './wrapped-commands';
import { gitVerdict } from './git-rules';
import { passGitCall } from './pass-git';
import {
  classifyPath,
  hasGitPart,
  isOverLongPath,
  OVER_LONG_PATH_REFUSAL,
  realPathOf,
  resolveInRepoReadings,
} from './paths';
import { readOnlyShellRefusal } from './read-only';
import { throwawayGit } from './throwaway-git';
import { stringField, ToolInput } from './tool-input';
import type { AskKind } from './unattended';
import {
  commandName,
  findExecCommands,
  leadingWords,
  parseShell,
  hidesEnvCommand,
  redirectionSpan,
  withoutRedirections,
  redirectionHidesCommand,
  stripCommandPrefixes,
  type ShellSegment,
} from './shell-words';

export interface GuardInput {
  readonly toolName: string;
  readonly toolInput: unknown;
  readonly repoPath: string;
  /**
   * The directory the call runs in, from the hook's `cwd`. Claude Code carries a `cd` from an earlier
   * Bash call into the next, so after one it is not `repoPath`. Absent where the caller has no hook
   * (tests), meaning `repoPath`.
   */
  readonly cwd?: string;
  /**
   * The session's temp folder, where a plain git command that names its repository there may write
   * (`throwawayGit`). Absent, every git write is refused.
   */
  readonly tempDir?: string;
  /** What a git or gh command that writes is refused with, in place of the lane's words; a chat's names its tools. */
  readonly gitWriteRefusal?: string;
  readonly areas: readonly AreaDef[];
  /**
   * A file in no area may be edited without a claim: an onboarding repair works on the project's own setup files
   * (10db.json, the Makefile, compose files) in a copy no other lane shares, and those are rarely in an area.
   */
  readonly editsUnowned?: boolean;
  readonly hazards: readonly HazardDef[];
  readonly claims: readonly { readonly kind: ClaimKind; readonly name: string }[];
  /** A read-only step: file writes and writing shell commands are refused, claims or not. */
  readonly readOnly: boolean;
  /**
   * The one writing command a read-only step may still run: a QA step's command that starts the app in
   * its copy (the project's copy app command), so its browser can reach a server the lane started. Only
   * the exact command, alone, passes the read-only refusal; every other rule still judges it.
   */
  readonly appCommand?: string;
  /**
   * The lane is a Workbench pass's, and `pages` are the areas that are pages in it: every page area
   * and each area with no role a task of the pass holds (`passPageAreas`). A file under one is that
   * page's alone, so only the lane holding it may write it, whatever shared area or hazard it holds
   * that also matches.
   */
  readonly inPass?: {
    readonly pages: readonly string[];
    /**
     * The project's base branch: a push to it, or to `main`, stays refused in a pass, while the
     * builder may allow another commit, push or merge on a card (`passGitCall`).
     */
    readonly baseBranch: string;
  };
  /** Paths the file tools may not touch: the data directory and the default account's sign-in. */
  readonly protectedPaths: readonly ProtectedPath[];
  /**
   * The session's own config directory and Claude Code session id. Claude Code saves a large tool
   * output under `<configDir>/projects/*\/<id>/tool-results/` and points the model at it, so Read and
   * Grep may open that directory. A lane's `filesDir` holds the pictures pasted into its task's
   * thread, which Read may open (Workbench spec §13).
   */
  readonly ownSession?: {
    readonly configDir: string;
    readonly providerSessionId: string | null;
    readonly filesDir?: string;
  };
  /** Present for a sandboxed lane: refuses reads and writes by the real path they name. */
  readonly fileAccess?: FileAccessJudge;
  /** Who judges this call: where a judge runs, the guard leaves it the rules in `JudgedRule`. */
  readonly judge: JudgeKind;
  /** An allow rule of the session covers this call, so it is settled before any judge sees it. */
  readonly coveredByAllowRule: boolean;
  /** The project's Web switch is on, so WebSearch and WebFetch go to a judge that runs, not a card. */
  readonly webOn?: boolean;
  /**
   * A person is in the session (the trust policy's `attended`); absent counts as attended. Only an
   * unattended lane's verdicts become skips.
   */
  readonly attended?: boolean;
  /**
   * Whether the project lists this host, for a command that names its own (`allowed_domains`). Present
   * only where the builder answers a card for another host while the command waits; absent, any such
   * list is refused.
   */
  readonly hostListed?: (host: string) => boolean;
  /** The project's Docker switch is on: an unattended lane's docker call is not refused here. */
  readonly dockerOn?: boolean;
  /**
   * The builder approved this exact call, skipped as a deploy in an earlier run (Run these now): the
   * floor's deploy refusal is lifted, and nothing else is.
   */
  readonly deployApproved?: boolean;
  /**
   * The call is a read of the builder's own Linear (`isLaneLinearRead`): a listed read tool on one of the
   * session's Linear servers, with a short input that holds no secret. It sends Linear only the ids and
   * filters it names, so it runs settled instead of going to the broker as a call that sends data out.
   */
  readonly linearRead?: boolean;
}

/** Why a read tool's call needs a person, from `FileAccessJudge.readAsk`. */
export interface ReadAsk {
  readonly reason: string;
  readonly secret?: true;
}

/**
 * Judges the real paths a file tool names. The guard takes it as a function so it need not import
 * the module that knows the sandbox's read policy.
 */
export interface FileAccessJudge {
  /** `cwd` is the directory a relative path is read from (the hook's); absent, the lane's copy. */
  /** `secret` is set when the refused path is a secret, which an unattended lane lists as a skip. */
  read(
    toolName: string,
    input: unknown,
    cwd?: string,
  ): 'ok' | { readonly refuse: string; readonly secret?: true };
  write(path: string): 'ok' | { refuse: string };
  /**
   * Why a read of these paths needs a person (outside what lanes may read), or null; `secret` when it
   * reaches the checkout's secret, whose card is the secret's own.
   */
  readAsk(toolName: string, input: unknown, cwd?: string): ReadAsk | null;
  /** Why a write to this path needs a person (a Claude Code config path), or null. */
  writeAsk(path: string): string | null;
}

/**
 * `ask` sends the call to the permission broker even where an allow rule or the permission mode
 * would approve it. An `allow` with `settled` (why) is approved by the hook itself, so neither the
 * classifier nor a card follows; a bare `allow` leaves the permission mode to decide.
 */
export type GuardVerdict =
  | { readonly decision: 'allow'; readonly settled?: string }
  /** `rule` names a refusal an unattended lane lists as a skip (`answerUnattended`). */
  | {
      readonly decision: 'deny';
      readonly reason: string;
      readonly rule?: DenyRule;
      /** Set when 10db's judge refused the call at a limit (null: it named none), not a rule. */
      readonly judged?: { readonly limit: LimitName | null };
    }
  /** `kind` says why, for an unattended lane's answer (`answerUnattended`); absent, it is skipped. */
  | { readonly decision: 'ask'; readonly reason: string; readonly kind?: AskKind };

/** A refusal an unattended lane lists: the floor's deploy, Docker while it is off, a closed secret. */
export type DenyRule = typeof JudgedRule.Deploy | 'docker_off' | 'secret_read';

const ALLOW: GuardVerdict = { decision: 'allow' };
/**
 * A deploy the builder's allow rule covers runs, as in Claude Code: the hook settles it, so no
 * classifier (which `classifyAllShell` would otherwise hand it to) or card stands in its way.
 */
const COVERED_DEPLOY: GuardVerdict = {
  decision: 'allow',
  settled: "The builder's allow rule covers this deploy, so it runs, as in Claude Code.",
};
const deny = (reason: string): GuardVerdict => ({ decision: 'deny', reason });

const DEPLOY = [
  /^(vercel|netlify)\b.*(\bdeploy|--prod)\b/,
  /^fly (deploy|launch)\b/,
  /^kubectl (apply|delete|rollout)\b/,
  /^terraform (apply|destroy)\b/,
  /^(npm|pnpm|yarn) publish\b/,
  /^cargo publish\b/,
  /^gh release create\b/,
];
const PATH_READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS']);
export { stringField };

function claimed(input: GuardInput, kind: ClaimKind, name: string): boolean {
  return input.claims.some((c) => c.kind === kind && c.name === name);
}

/** In a pass, the page a path belongs to that the lane does not hold, or null (spec §7.1, §7.3). */
function unheldPage(input: GuardInput, areas: readonly string[]): string | null {
  if (input.inPass === undefined) return null;
  const passPages = input.inPass.pages;
  const pages = areas.filter((name) => passPages.includes(name));
  if (pages.length === 0 || pages.some((p) => claimed(input, ClaimKind.Area, p))) return null;
  return pages[0] ?? null;
}

function judgeRelative(input: GuardInput, rel: string): GuardVerdict {
  const hit = classifyPath(rel, input.areas, input.hazards);
  // Checked before a held hazard allows the path: holding a hazard or a shared area that also
  // matches a page's file is not holding the page.
  const page = unheldPage(input, hit.areas);
  if (page !== null)
    return deny(
      `${rel} belongs to page "${page === WHOLE_PROJECT_PAGE.name ? WHOLE_PROJECT_PAGE.label : page}", which this task does not hold in the UI Workbench. Leave it to the task that holds that page.`,
    );
  const missingHazard = hit.hazards.find((h) => !claimed(input, ClaimKind.Hazard, h));
  if (missingHazard) {
    // A pass's page keeps its work at its own ref, which the restore tool can't read as committed.
    const undo =
      input.inPass === undefined
        ? ` To undo your own change to it instead, call ${McpToolName.RestoreCommitted} with its path.`
        : '';
    return deny(
      `${rel} is in the "${missingHazard}" hazard. Call the request_claim tool with kind "hazard" and name "${missingHazard}" first.${undo}`,
    );
  }
  if (hit.hazards.length > 0) return ALLOW;
  if (input.editsUnowned === true && hit.areas.length === 0) return ALLOW;
  if (input.inPass !== undefined) {
    if (hit.areas.some((a) => claimed(input, ClaimKind.Area, a))) return ALLOW;
  } else {
    // Outside a pass a file belongs to the first matching area, and only its holder may edit it.
    const [owner, ...others] = hit.areas;
    if (owner !== undefined) {
      if (claimed(input, ClaimKind.Area, owner)) return ALLOW;
      if (others.length === 0)
        return deny(
          `${rel} is outside your claims (it is in area "${owner}"). Call the request_claim tool for the area you need.`,
        );
      const also = ` (it also matches "${others.join('", "')}"; the first area in the project's list owns a shared file)`;
      return deny(
        `${rel} belongs to area "${owner}"${also}. Call the request_claim tool for area "${owner}".`,
      );
    }
  }
  const which = hit.areas.length > 0 ? `area "${hit.areas.join('", "')}"` : 'no area';
  return deny(
    `${rel} is outside your claims (it is in ${which}). Call the request_claim tool for the area you need.`,
  );
}

/** Every reading of the path (as the kernel opens it, and with `..` collapsed) must be allowed. */
function judgeFile(input: GuardInput, filePath: string): GuardVerdict {
  if (isOverLongPath(filePath)) return deny(OVER_LONG_PATH_REFUSAL);
  const where = resolveInRepoReadings(input.repoPath, filePath);
  if (!where.inside)
    return deny(`${filePath} is outside the repository. Edit files inside ${input.repoPath} only.`);
  for (const rel of where.rels) {
    const verdict = judgeRelative(input, rel);
    if (verdict.decision === 'deny') return verdict;
  }
  return ALLOW;
}

function isRecursiveRm(words: readonly string[]): boolean {
  return words.some((w) => w === '--recursive' || /^-[a-zA-Z]*[rR]/.test(w));
}

/** A plain path: these characters only, after an optional `~` or `~/` at the very start. */
const PLAIN_PATH = /^(?:~(?=\/|$))?[A-Za-z0-9_\-./@+%,:]*$/;
/**
 * A last segment with wildcards: no leading `.`, no character but these and `*` and `?`, and no two
 * `*` side by side, which zsh's `globstarshort` turns into a walk that follows links.
 */
const WILDCARD_SEGMENT = /^(?!.*\*\*)[A-Za-z0-9_\-*?][A-Za-z0-9_\-.*?]*$/;
const MAX_WILDCARDS = 4;
/**
 * A redirection or here-document anywhere in the segment, or a quoted word that looks like one:
 * which words it takes as its target cannot be told apart from the paths rm removes.
 */
const REDIRECTION = /[<>]/;
const UNREAD_WORDS =
  "The command has words the guard cannot read: an ANSI-C escape it does not decode (such as $'\\q' or a NUL), a / or newline decoded inside a word, or a lone { or } in the middle of a command. Write the words plainly.";
const HIDDEN_BY_REDIRECTION =
  "A redirection among a wrapper's words, or one the guard does not recognize, hides which command runs. Put redirections after the command.";
const HIDDEN_BY_ENV =
  'env -S, or an env option not spelled in full, hides the command it runs. Run the command itself instead.';
const UNJUDGED_RM = 'rm -r argument uses shell syntax the guard does not judge; name the paths.';

function expandTilde(path: string): string {
  return path.startsWith('~') ? path.replace(/^~/, homedir()) : path;
}

/**
 * Judges one plain path an `rm -r` of `arg` would remove: it must be inside the repository and not
 * `.git`, on every reading. Its repo-relative readings when it passes.
 */
function rmPath(
  input: GuardInput,
  arg: string,
  path: string,
): { verdict: GuardVerdict } | { rels: string[] } {
  if (hasGitPart(path)) return { verdict: deny('rm -r of a .git path is never allowed.') };
  const where = resolveInRepoReadings(input.repoPath, path);
  if (!where.inside)
    return {
      verdict: deny(
        `rm -r of ${arg} reaches outside the repository (or is the repository itself).`,
      ),
    };
  if (where.rels.some(hasGitPart))
    return { verdict: deny('rm -r of a .git path is never allowed.') };
  return { rels: where.rels };
}

function holdsGit(directory: string): boolean {
  try {
    lstatSync(join(directory, '.git'));
    return true;
  } catch {
    return false;
  }
}

/**
 * Judges a plain directory followed by one wildcard segment (`dist/*`, `build/*.o`). Nothing is
 * listed or matched: the directory must be inside the repository and hold no `.git` entry, since
 * `dotglob` or `GLOB_DOTS` set in the same command would let the wildcard reach it.
 */
function rmWildcard(input: GuardInput, ctx: JudgedContext, arg: string): GuardVerdict | null {
  // Syntax this judge does not read: with a judge running, the argument is left to it.
  const unjudged = judgedRuleApplies(JudgedRule.UnjudgedRm, ctx) ? deny(UNJUDGED_RM) : null;
  const cut = arg.lastIndexOf('/');
  const prefix = cut === -1 ? '' : arg.slice(0, Math.max(cut, 1));
  const segment = arg.slice(cut + 1);
  const wildcards = segment.replace(/[^*?]/g, '').length;
  if (!WILDCARD_SEGMENT.test(segment) || wildcards === 0 || wildcards > MAX_WILDCARDS)
    return unjudged;
  if (!PLAIN_PATH.test(prefix)) return unjudged;
  let root: string;
  try {
    root = realPathOf(input.repoPath);
  } catch {
    return deny(`rm -r of ${arg} cannot be judged: the repository cannot be resolved.`);
  }
  let directories = [root];
  if (prefix !== '') {
    const target = rmPath(input, arg, expandTilde(prefix));
    if ('verdict' in target) return target.verdict;
    directories = target.rels.map((rel) => join(root, rel));
  }
  for (const directory of directories) {
    if (!isDirectory(directory))
      return deny(`rm -r of ${arg} needs ${prefix} to be a directory in the repository.`);
    if (holdsGit(directory))
      return deny(`rm -r of ${arg} could reach the .git beside it; name the paths.`);
  }
  return null;
}

/**
 * The words of an `rm` that may name paths. Options end at the first `--` or the first operand:
 * after either, BSD rm takes every word as a path, `-d/../.git` too. GNU rm still reads a `-` word
 * after an operand as an option; judging it as a path as well only refuses more.
 */
function rmArguments(words: readonly string[]): string[] {
  const args: string[] = [];
  let options = true;
  for (const word of words.slice(1)) {
    if (options && word === '--') {
      options = false;
      continue;
    }
    if (options && word.startsWith('-') && word !== '-') continue;
    options = false;
    args.push(word);
  }
  return args;
}

/**
 * Judges each argument of an `rm -r`. An argument is judged only as a plain path or as a plain
 * directory followed by one wildcard segment; any other shell syntax (grouping, braces, classes,
 * escapes, `~user`, `=cmd`, deeper wildcards, redirections) is refused, and the lane names the
 * paths instead. Quotes are not a special case: the parser drops them and the same rules apply.
 */
function rmVerdict(
  input: GuardInput,
  ctx: JudgedContext,
  words: readonly string[],
  afterCd: boolean,
  segment: { readonly raw: string; readonly separator: string; readonly words: readonly string[] },
): GuardVerdict | null {
  if (!isRecursiveRm(words)) return null;
  const refusesUnjudged = judgedRuleApplies(JudgedRule.UnjudgedRm, ctx);
  // A `(` straight after the arguments is zsh glob grouping, never a subshell.
  const unjudgedSyntax =
    segment.separator === '(' ||
    REDIRECTION.test(segment.raw) ||
    segment.words.some((w) => REDIRECTION.test(w));
  if (afterCd || unjudgedSyntax) {
    if (refusesUnjudged) {
      return deny(
        afterCd
          ? 'rm -r after cd is not allowed: the working directory is not the repository.'
          : UNJUDGED_RM,
      );
    }
    // Paths cannot be judged from here, but an over-long one is refused whatever judge runs.
    return rmArguments(words).some(isOverLongPath) ? deny(OVER_LONG_PATH_REFUSAL) : null;
  }
  for (const arg of rmArguments(words)) {
    if (isOverLongPath(arg)) return deny(OVER_LONG_PATH_REFUSAL);
    if (arg.includes('$')) {
      if (refusesUnjudged) return deny(`rm -r of ${arg} uses a variable the guard cannot resolve.`);
      continue;
    }
    if (PLAIN_PATH.test(arg)) {
      const target = rmPath(input, arg, expandTilde(arg));
      if ('verdict' in target) return target.verdict;
      continue;
    }
    const verdict = rmWildcard(input, ctx, arg);
    if (verdict) return verdict;
  }
  return null;
}

export const shellQuote = (word: string): string => `'${word.replaceAll("'", "'\\''")}'`;

/**
 * The shell command lines a command's words run: the words themselves when a shell heads them, and
 * a shell a runner chain runs (`docker compose exec -T backend sh -c '…'`, `uv run bash -c '…'`).
 * A runner's flag the guard has no table for may take a value and move where its command starts,
 * so behind a runner any shell word with a `-c` flag or a here-string after it counts too.
 */
export function shellLines(words: readonly string[]): string[][] {
  const lines: string[][] = SHELLS.has(commandName(words[0] ?? '')) ? [[...words]] : [];
  const starts = runCommandStarts(words);
  if (starts.length === 0) return lines;
  words.forEach((word, at) => {
    if (at === 0 || !SHELLS.has(commandName(word))) return;
    const rest = words.slice(at + 1);
    const script = rest.some((w) => SHELL_C_FLAG.test(w) || isHereString(w));
    if (starts.includes(at) || script) lines.push(words.slice(at));
  });
  return lines;
}

const DIRECTORY_CHANGES: ReadonlySet<string> = new Set(['cd', 'pushd', 'popd']);

/**
 * The readings of a command's words a matcher must try. The parser keeps no mark of a quoted word,
 * so a quoted `'>'` is an argument the stripped reading would lose: the words as written, with each
 * redirection and its target dropped, and with only the operator words dropped. A match in any
 * reading counts.
 */
export function redirectionViews(words: readonly string[]): string[][] {
  const operatorsOnly = words.filter((_, i) => {
    const before = i > 0 && redirectionSpan(words, i - 1) === 2;
    return redirectionSpan(words, i) === 0 || before;
  });
  // Any word with a `<` or `>` goes, with a bare descriptor number before it (`2 >f`) and a
  // `{name}` descriptor variable, whatever the parser made of them.
  const angled = words.filter((word, i) => {
    const next = words[i + 1] ?? '';
    return !/[<>]/.test(word) && !(/^\d+$/.test(word) && /[<>]/.test(next));
  });
  return [[...words], withoutRedirections(words), operatorsOnly, angled];
}

/** The views of `redirectionViews`, each followed by the command lines wrapped inside it. */
export function redirectionReadings(words: readonly string[]): string[][] {
  return redirectionViews(words).flatMap((view) => [view, ...executableTails(view)]);
}

/** What a refused git write is told where the session has a temp folder. */
const THROWAWAY_HINT =
  ' A throwaway repository in the temp folder takes git writes when each command names it: git -C "$TMPDIR/name" commit …';

/** What the git and gh rules refuse about a command line that starts with either program. */
function wrappedVerdict(line: readonly string[], writeWords?: string, gitHint = ''): string | null {
  const [program = ''] = line;
  const verdict = program === 'git' ? gitVerdict(line) : program === 'gh' ? ghVerdict(line) : null;
  if (verdict === null) return null;
  if (verdict.write !== true) return verdict.deny;
  // A session whose writes go through tools says so in its own words; a refusal about running a program keeps its own.
  return `${writeWords ?? verdict.deny}${program === 'git' ? gitHint : ''}`;
}

/**
 * git or gh behind `xargs` or `parallel`: the arguments arrive on standard input, so what is fed
 * cannot be read: a fed word can be a subcommand or an option (`git grep --open-files-in-pager=…`,
 * `gh api -XPOST`), so the line is always refused.
 */
function fedRefusal(words: readonly string[]): string | null {
  const feeder = words.findIndex((word) => FEEDERS.has(commandName(word)));
  if (feeder < 0) return null;
  const at = words.findIndex((word, i) => i > feeder && (word === 'git' || word === 'gh'));
  if (at < 0) return null;
  const line = words.slice(at);
  return (
    wrappedVerdict(line) ?? `${line[0] ?? ''} is fed its arguments, which the guard cannot read.`
  );
}

/** The command a segment runs, past reserved words, assignments and wrappers. */
export function commandOf(segment: ShellSegment): {
  readonly words: string[];
  readonly outOfOrder: boolean;
  /** env hides the command it runs: a split string, or a long option not spelled in full. */
  readonly hiddenByEnv: boolean;
  /** A redirection among the prefix words, or one the guard does not read, may hide the command. */
  readonly hiddenByRedirection: boolean;
} {
  const leading = leadingWords(segment);
  return {
    words: stripCommandPrefixes(leading.command, {
      lookThroughRunners: true,
      skipRedirections: true,
    }),
    outOfOrder: leading.outOfOrder,
    hiddenByEnv: hidesEnvCommand(leading.command),
    hiddenByRedirection: leading.hiddenByRedirection || redirectionHidesCommand(leading.command),
  };
}

const ANGLE = /[<>]/;

/**
 * `commandOf` for a line of here-document data, where a quoted `<` or `>` is text and hides nothing:
 * `print("<b>")` in a script holds no redirection. The words keep their text.
 */
function dataCommandOf(segment: ShellSegment): ReturnType<typeof commandOf> {
  const masked = segment.words.map((word, i) =>
    segment.angledWords[i] === true ? word : word.replaceAll(/[<>]/g, '_'),
  );
  const found = commandOf({ ...segment, words: masked });
  const at = masked.length - found.words.length;
  const words = found.words.map((word, i) => {
    const written = segment.words[at + i] ?? word;
    return ANGLE.test(written) ? written : word;
  });
  return { ...found, words };
}

/**
 * The commands an unquoted `<` or `>` may hide in a segment, as shell text. Each word that holds one
 * is dropped, or cut to the text before it, which the shell passes (`git>x push` runs `git push`);
 * either way the word after a bare operator is read as its target and as an argument. Quoted words
 * stay, so `env >x sh -c 'git push >y'` still shows its script. A pipe into the segment and a `(`
 * after it stay, since the rules for a shell and for `rm -r` read them.
 */
function hiddenCommands(segment: ShellSegment, piped: boolean): string[] {
  const { words, angledWords, beforeAngles } = segment;
  const isTarget = (i: number): boolean =>
    angledWords[i - 1] === true && /[<>][-&|!]?$/.test(words[i - 1] ?? '');
  const reading = (cutsWords: boolean, dropsTargets: boolean): string => {
    const kept = words.flatMap((word, i) => {
      if (angledWords[i] === true) return cutsWords ? (beforeAngles[i] ?? []) : [];
      return dropsTargets && isTarget(i) ? [] : [word];
    });
    return `${piped ? ': | ' : ''}${kept.map(shellQuote).join(' ')}${segment.separator === '(' ? ' (' : ''}`;
  };
  return [
    ...new Set([
      reading(false, false),
      reading(false, true),
      reading(true, false),
      reading(true, true),
    ]),
  ];
}

/** Whether the segments hold a `cd`, `pushd` or `popd`, in an `eval` or a nested script too. */
function changesDirectory(segments: readonly ShellSegment[]): boolean {
  return segments.some((segment) => {
    const { words } = commandOf(segment);
    const head = words[0] ?? '';
    const nested = [...segment.nested, ...segment.hereDocuments];
    const scripts = head === 'eval' ? [words.slice(1).join(' '), ...nested] : nested;
    return (
      DIRECTORY_CHANGES.has(head) ||
      scripts.some((script) => changesDirectory(parseShell(script).segments))
    );
  });
}

/**
 * Commands that read a here-document as data, not as shell. A here-document body is always judged
 * as shell; only when its reader is one of these, and the segment's output is not forwarded to
 * another command, is the brace-group rule relaxed, so `console.log({a: 1})` or a JSON file passes,
 * and a `<` or `>` that would hide a command is judged by what it could hide, so `if n<3:` passes.
 * `psql` and `sqlite3` are not here: their meta-commands (`\!`, `.shell`) run shell.
 */
const DATA_READERS: ReadonlySet<string> = new Set([
  'cat',
  'tee',
  'python',
  'python3',
  'node',
  'jq',
  'ruby',
  'perl',
  'git',
]);

/** Reserved words that close a loop or a conditional; piped, the body's output reaches the pipe. */
const BODY_CLOSERS: ReadonlySet<string> = new Set(['done', 'fi', 'esac']);

/**
 * Whether the command, its substitutions and here-documents included, sets output up to reach
 * another process in a way one segment does not show: a `>(…)` or `<(…)` anywhere, an `exec` with
 * a redirection, a `coproc`, or a loop or conditional whose close pipes onward. Then no
 * here-document in the whole command is data.
 */
function forwardsOutput(segments: readonly ShellSegment[]): boolean {
  return segments.some((segment) => {
    const exec = segment.words.findIndex((w) => commandName(w) === 'exec');
    return (
      segment.processSubstitution ||
      segment.words.includes('coproc') ||
      (exec !== -1 && segment.words.slice(exec + 1).some((w) => ANGLE.test(w))) ||
      (BODY_CLOSERS.has(segment.words[0] ?? '') && segment.separator === '|') ||
      [...segment.nested, ...segment.hereDocuments].some((body) =>
        forwardsOutput(parseShell(body).segments),
      )
    );
  });
}

interface NestedScript {
  /**
   * The script is a here-document body read as data, so a brace in it is not group syntax and a `<`
   * or `>` may be a comparison or an arrow.
   */
  readonly bodyAsData?: boolean;
  /**
   * The script's output reaches another command (a substitution body, a script a forwarding
   * segment runs, or anything `forwardsOutput` finds), so a here-document a data reader takes in it
   * may still run as shell elsewhere.
   */
  readonly forwarded?: boolean;
  /**
   * The script runs beside the session (an `&`, a coprocess, the Bash tool's background flag, a
   * Monitor), where a loop with no end holds a core. A segment the guard can't read there may hide
   * one, so the unread-shell and pipe-into-shell refusals stand under every judge and the loop's
   * card is never lost to one.
   */
  readonly background?: boolean;
  /**
   * The segments that are git calls in a throwaway repository (`throwawayGit`), which the git rules
   * leave alone. Set for the command line itself, never for a script inside it.
   */
  readonly throwaway?: ReadonlySet<number>;
}

/** Whether a segment of the line starts a job that runs beside it: an `&` or a coprocess. */
function startsJob(segments: readonly ShellSegment[]): boolean {
  return segments.some((segment) => segment.separator === '&' || segment.words.includes('coproc'));
}

function judgeShell(
  input: GuardInput,
  ctx: JudgedContext,
  command: string,
  depth = 0,
  nested: NestedScript = {},
): GuardVerdict {
  const bodyAsData = nested.bodyAsData === true;
  const parse = parseShell(command);
  const background = nested.background === true || startsJob(parse.segments);
  const applies = (rule: JudgedRule): boolean =>
    (background && (rule === JudgedRule.UnreadShell || rule === JudgedRule.PipeIntoShell)) ||
    judgedRuleApplies(rule, ctx);
  const forwarded = nested.forwarded === true || forwardsOutput(parse.segments);
  const read = bodyAsData ? dataCommandOf : commandOf;
  const segments = parse.segments.map((segment) => ({ segment, ...read(segment) }));
  const ordered = parse.certain && !segments.some((s) => s.outOfOrder);
  // Whether the shell may have changed directory by now, which `rm -r` needs to know. When the
  // order is not certain (a loop, a function), a `cd` anywhere may come before any segment.
  let afterCd = !ordered && changesDirectory(parse.segments);
  let coveredDeploy = false;
  let previousSeparator = '';
  for (const [at, { segment, words, hiddenByEnv, hiddenByRedirection }] of segments.entries()) {
    const head = words[0] ?? '';
    const piped = previousSeparator === '|';
    previousSeparator = segment.separator;
    const unread = !segment.wordsCertain || (!bodyAsData && !segment.bracesCertain);
    // In data a `<` or `>` is mostly no redirection, so what it would hide is judged instead of
    // refusing the line, which then goes through every check below as well.
    const judgesHidden =
      hiddenByRedirection &&
      bodyAsData &&
      !unread &&
      !hiddenByEnv &&
      !afterCd &&
      depth < 3 &&
      applies(JudgedRule.UnreadShell);
    if (judgesHidden) {
      for (const script of hiddenCommands(segment, piped)) {
        const verdict = judgeShell(input, ctx, script, depth + 1, {
          bodyAsData,
          forwarded: forwarded || segment.outputForwarded,
          background,
        });
        if (verdict.decision === 'deny') return verdict;
      }
    } else if (unread || hiddenByRedirection || hiddenByEnv) {
      if (applies(JudgedRule.UnreadShell)) {
        if (unread) return deny(UNREAD_WORDS);
        if (hiddenByRedirection) return deny(HIDDEN_BY_REDIRECTION);
        if (head !== 'sudo') return deny(HIDDEN_BY_ENV);
      }
      // A segment the guard cannot read is left to the judge; sudo is never allowed.
      if (head === 'sudo') return deny('sudo is never allowed.');
      continue;
    }
    if (head === 'sudo') return deny('sudo is never allowed.');
    // Substitutions always run as shell, and their output may reach a shell the guard does not
    // see (`watch "$(…)"`, a here-document a shell reads), so a here-document inside one is never
    // data.
    for (const body of segment.nested) {
      const verdict = judgeShell(input, ctx, body, depth, { forwarded: true, background });
      if (verdict.decision === 'deny') return verdict;
    }
    // A script this segment runs (`sh -c`, `find -exec`, `eval`) writes where the segment writes.
    const inner: NestedScript = {
      bodyAsData,
      forwarded: forwarded || segment.outputForwarded,
      background,
    };
    // A here-document body is always judged as shell. Its braces are data only when a known data
    // reader takes it and its output is not forwarded (a pipe, a process substitution, a group or
    // subshell that is piped, a substitution body, or anything `forwardsOutput` finds in the whole
    // command), so an interpreter reached through a wrapper or a pipeline, or a body
    // that reaches a shell through the reader's output, is still judged with the brace-group rule.
    const bodyIsData = DATA_READERS.has(head) && !segment.outputForwarded && !forwarded;
    for (const body of segment.hereDocuments) {
      const verdict = judgeShell(input, ctx, body, depth, {
        bodyAsData: bodyAsData || bodyIsData,
        forwarded,
        background,
      });
      if (verdict.decision === 'deny') return verdict;
    }
    const shells = shellLines(words);
    if (shells.length > 0 && piped && applies(JudgedRule.PipeIntoShell)) {
      return deny('Piping into a shell runs commands the guard cannot see.');
    }
    for (const script of shells.flatMap(shellScripts)) {
      if (depth >= 3) break;
      const verdict = judgeShell(input, ctx, script, depth + 1, inner);
      if (verdict.decision === 'deny') return verdict;
    }
    if (head === 'find' && depth < 3) {
      for (const exec of findExecCommands(words)) {
        const verdict = judgeShell(input, ctx, exec.map(shellQuote).join(' '), depth + 1, inner);
        if (verdict.decision === 'deny') return verdict;
      }
    }
    if (head === 'eval' && depth < 3) {
      const script = words.slice(1).join(' ');
      const verdict = judgeShell(input, ctx, script, depth + 1, inner);
      if (verdict.decision === 'deny') return verdict;
      // eval runs in this shell, so a `cd` in it moves this shell.
      if (changesDirectory(parseShell(script).segments)) afterCd = true;
    }
    const lines = nested.throwaway?.has(at) === true ? [] : [words, ...executableTails(words)];
    const gitHint = input.tempDir === undefined ? '' : THROWAWAY_HINT;
    for (const line of lines) {
      const verdict = wrappedVerdict(line, input.gitWriteRefusal, gitHint);
      if (verdict) return deny(verdict);
    }
    const refused = fedRefusal(leadingWords(segment).command);
    if (refused) return deny(refused);
    if (head === 'rm') {
      const verdict = rmVerdict(input, ctx, words, afterCd, segment);
      if (verdict) return verdict;
    }
    if (DIRECTORY_CHANGES.has(head)) afterCd = true;
    const readings = redirectionReadings(words).map((reading) => commandForms(reading));
    if (DEPLOY.some((re) => readings.some((forms) => forms.lines.some((l) => re.test(l))))) {
      // A deploy the builder approved by its exact call lifts this refusal alone: every other
      // check of this segment, the rest of the line and the hook's own still run.
      if (applies(JudgedRule.Deploy) && input.deployApproved !== true)
        return {
          decision: 'deny',
          reason: 'Deploy and publish commands are never run by agents.',
          rule: JudgedRule.Deploy,
        };
      if (ctx.coveredByAllowRule) coveredDeploy = true;
    }
    const line = words.join(' ');
    for (const hazard of input.hazards) {
      if (
        hazard.commands.some((c) =>
          readings.some((forms) => forms.bare.some((f) => startsWithWords(f, c.split(' ')))),
        ) &&
        !claimed(input, ClaimKind.Hazard, hazard.name)
      ) {
        return deny(hazardCommandRefusal(line, hazard.name));
      }
    }
  }
  return coveredDeploy ? COVERED_DEPLOY : ALLOW;
}

/**
 * Why a command that needs a hazard the lane doesn't hold is refused, and what to do instead. A
 * dependency change also names install_dependencies: the sandbox can't install, so holding the hazard
 * alone would only move the failure.
 */
function hazardCommandRefusal(line: string, hazard: string): string {
  const claim = `"${line}" needs the "${hazard}" hazard claim. Call ${McpToolName.RequestClaim} with kind "hazard" and name "${hazard}" first.`;
  if (hazard !== DEPS_HAZARD) return claim;
  return `${claim} Your sandbox can't install dependencies: in a pnpm project, edit package.json with an exact version, then call ${McpToolName.InstallDependencies}, which installs and writes pnpm-lock.yaml for you. Never run pnpm add or pnpm install yourself.`;
}

/**
 * Tools a read-only step may call besides Bash and the 10db MCP server's own tools. ToolSearch only
 * loads a deferred tool's schema; each tool it loads is still judged when called, and without it a
 * Claude QA step can't reach report_pages or its browser.
 */
const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'ToolSearch',
  'Read',
  'Glob',
  'Grep',
  'LS',
  'TodoWrite',
  'NotebookRead',
  'WebFetch',
  'WebSearch',
  'Skill',
  'BashOutput',
  'KillShell',
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
]);
const PASS_GIT_ASK =
  'A commit, a push or a merge in the UI Workbench runs once the builder allows it: 10db runs it outside the sandbox, with their git.';
const READ_ONLY_REFUSAL =
  'This step is read-only. Describe the change in mcp__10db__complete_step; the implement step makes it.';

/** The PreToolUse decision for a managed session (spec §8.2). Rules only; never an LLM. */
export function judgeToolUse(input: GuardInput): GuardVerdict {
  // Every tool, in every step kind: no path under the data directory or the default sign-in.
  const searches = input.toolName === 'Grep' || input.toolName === 'Glob';
  // The search path keeps its `..`, so a pattern under it is judged on each reading.
  const searchPath = stringField(input.toolInput, 'path') ?? '.';
  // A relative path is read from where the call runs: an earlier Bash call's `cd` moved it off the
  // copy's root, and the file tools follow it there.
  const from = input.cwd !== undefined && isAbsolute(input.cwd) ? input.cwd : input.repoPath;
  const base = isAbsolute(searchPath) ? searchPath : `${from}${sep}${searchPath}`;
  for (const field of ['file_path', 'notebook_path', 'path', 'pattern'] as const) {
    // Grep's pattern is a regular expression, not a path; Glob's is a path pattern under `path`.
    if (field === 'pattern' && input.toolName !== 'Glob') continue;
    const value = stringField(input.toolInput, field);
    if (value === null) continue;
    const own =
      input.ownSession !== undefined &&
      (((input.toolName === 'Read' || input.toolName === 'Grep') &&
        isOwnToolResult(input.ownSession, value, from)) ||
        (input.toolName === 'Read' && isOwnFile(input.ownSession.filesDir, value, from)));
    if (own) continue;
    const refusal = pathRefusal(value, field === 'pattern' ? base : from, input.protectedPaths, {
      contains: searches && (field === 'path' || field === 'pattern'),
    });
    if (refusal) return deny(refusal);
  }
  if (input.fileAccess && PATH_READ_TOOLS.has(input.toolName)) {
    const verdict = input.fileAccess.read(input.toolName, input.toolInput, from);
    if (verdict !== 'ok')
      return verdict.secret === true
        ? { decision: 'deny', reason: verdict.refuse, rule: 'secret_read' }
        : deny(verdict.refuse);
  }
  if (isEditTool(input.toolName)) {
    if (input.readOnly) return deny(READ_ONLY_REFUSAL);
    const filePath = editPathOf(input.toolName, input.toolInput);
    if (filePath !== null && input.fileAccess) {
      const verdict = input.fileAccess.write(filePath);
      if (verdict !== 'ok') return deny(verdict.refuse);
    }
    return filePath === null ? ALLOW : judgeFile(input, filePath);
  }
  // Monitor runs its command in a shell like Bash does, so the same rules judge it. A read-only step
  // refuses it below, as it refuses every tool its list leaves out.
  if (input.toolName === 'Bash' || (input.toolName === 'Monitor' && !input.readOnly)) {
    const command = stringField(input.toolInput, 'command');
    if (command === null) return ALLOW;
    const appCommand = input.appCommand?.trim() ?? '';
    const startsApp = appCommand !== '' && command.trim() === appCommand;
    if (input.readOnly && !startsApp) {
      const refusal = readOnlyShellRefusal(command);
      if (refusal) return deny(refusal);
    }
    // In a pass the builder may let a plain commit, push or merge run, on a card, as in Claude Code.
    if (input.toolName === 'Bash' && input.inPass !== undefined) {
      const call = passGitCall(command, input.inPass.baseBranch, input.tempDir);
      if (call?.kind === 'run') return { decision: 'ask', reason: PASS_GIT_ASK, kind: 'pass_git' };
      if (call?.kind === 'refuse') return deny(call.reason);
    }
    const ctx = {
      judge: input.judge,
      coveredByAllowRule: input.coveredByAllowRule,
      namesGit: namesGitOrGh(command),
      namesSudo: namesSudo(command),
    };
    const background =
      input.toolName === 'Monitor' ||
      runsInBackground(ToolInput.safeParse(input.toolInput).data ?? {});
    const throwaway =
      input.tempDir === undefined ? {} : { throwaway: throwawayGit(command, input.tempDir) };
    return judgeShell(input, ctx, command, 0, { background, ...throwaway });
  }
  if (
    input.readOnly &&
    !READ_ONLY_TOOLS.has(input.toolName) &&
    !input.toolName.startsWith('mcp__10db__')
  )
    return deny(READ_ONLY_REFUSAL);
  return ALLOW;
}
