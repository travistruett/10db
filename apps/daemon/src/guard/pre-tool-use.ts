import { isAbsolute, posix, resolve, sep } from 'node:path';
import { ClaimKind, clipText, JudgeKind, type HazardDef } from '@10db/contracts';
import { z } from 'zod';
import { ENDLESS_FILES, runsInBackground, startsEndlessBackgroundLoop } from './background-loops';
import { isOwnFile } from './account-rules';
import { editPathOf, isEditTool } from './edit-path';
import { hazardHit } from './hazards';
import { hostListOf, listedHostName } from './host-list';
import { judgeToolUse, type GuardInput, type GuardVerdict } from './judge';
import { JudgedRule, judgedRuleApplies } from './judged-rules';
import { foldPathCase, joinedAsWritten, realPathReadings, resolveInRepoReadings } from './paths';
import { laneReadOnlyWords } from './read-only';
import { splitCommand, stripCommandPrefixes } from './shell-words';
import { CLAUDE_TOOLS_REVIEWED } from './reviewed-tools';
import { fileWordsOf } from './sed-print';
import { stringField } from './tool-input';
import { firstUnread } from './unread-commands';
import { AskKind } from './unattended';
import { unreadableHazard } from './unread-hazards';

/**
 * Tools whose `allowed_domains` names hosts the command may reach. In auto mode Claude Code's
 * classifier alone reviews the list and the sandbox lets the command reach them, with no network
 * prompt, so a card for a host has to come from the hook's own ask; in default mode it ignores the
 * list. WebSearch's field of that name only filters results.
 */
const HOST_LIST_TOOLS: ReadonlySet<string> = new Set(['Bash', 'Monitor']);
const ToolInputRecord = z.record(z.string(), z.unknown());

/** Promises no card: the sessions that read this raise none for a host list. */
const HOST_LIST_REFUSED =
  "allowed_domains can't open a host here, even where Claude Code's own message suggests it. Run the command without it: the hosts the project lists still work. For another host, ask the builder (ask_human, category access, where you have it) or work without it.";
const UNLISTED_HOST =
  'This command names a host the project does not list, so the builder decides whether it reaches it.';

/**
 * WebFetch reaches its host from Claude Code's own process, outside the sandbox's network proxy and
 * its one card per host, so the broker judges every one.
 */
const BROKER_JUDGES: Readonly<Record<string, string>> = {
  WebFetch:
    'WebFetch reaches its host from Claude Code itself, outside the sandbox; 10db judges every WebFetch.',
};

/**
 * A Monitor call that may run without the broker: its command runs inside the sandbox like a Bash
 * command's (probed: a write outside the profile's paths fails in Monitor as in Bash), so it gets
 * Bash's checks. Any other input key (`ws` opens a socket from Claude Code's own process, outside the
 * sandbox's network proxy), or no command, goes to the broker.
 */
export const MONITOR_INPUT_KEYS: ReadonlySet<string> = new Set([
  'command',
  'description',
  'timeout_ms',
]);

/**
 * Tools that reach a host or an MCP server from Claude Code's own process, outside the sandbox's
 * network proxy: web search, MCP resources, and the tools of a repo's MCP servers.
 */
const OUT_OF_PROXY_TOOLS: ReadonlySet<string> = new Set([
  'WebSearch',
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
]);
/** The web tools a lane's agent judges itself where it can (`GuardInput.webOn`). */
const WEB_TOOLS: ReadonlySet<string> = new Set(['WebSearch', 'WebFetch']);
const READ_FAMILY: ReadonlySet<string> = new Set(['Read', 'Grep', 'Glob', 'LS']);

/**
 * The tools Claude Code's classifier may decide, each still subject to the checks below. Every other
 * tool name, including one added by a later Claude Code, goes to the broker: some of them act from
 * Claude Code's own unsandboxed process (EnterWorktree runs `git worktree add`) or outlive the lane
 * (CronCreate, ScheduleWakeup, RemoteTrigger).
 */
export const CLASSIFIER_TOOLS: ReadonlySet<string> = new Set([
  'Read',
  'Glob',
  'Grep',
  'LS',
  'Edit',
  'Write',
  'MultiEdit',
  'NotebookEdit',
  'NotebookRead',
  'Bash',
  'Monitor',
  'BashOutput',
  'KillShell',
  'TaskStop',
  'TodoWrite',
  'TaskCreate',
  'TaskGet',
  'TaskUpdate',
  'TaskList',
  'Task',
  'Agent',
  'Skill',
  'AskUserQuestion',
  'ToolSearch',
  'EnterPlanMode',
  'ExitPlanMode',
]);

function actsOutsideSandboxProxy(toolName: string): boolean {
  if (OUT_OF_PROXY_TOOLS.has(toolName)) return true;
  return toolName.startsWith('mcp__') && !toolName.startsWith('mcp__10db__');
}

/**
 * A command nested deeply enough to overflow the stack in a shell scanner is one nothing can read. The
 * name is checked because the error may come from another realm.
 */
export function isTooDeep(cause: unknown): boolean {
  return cause instanceof Error && cause.name === 'RangeError';
}

/** What may run a hazard: a part of the command, and why 10db can't read it when only that is known. */
interface HazardDoubt {
  readonly part: string;
  readonly why: string | null;
}

/** The part of the command that may run a hazard in `hazards`, or null when it can run none. */
function mayRunHazard(command: string, hazards: readonly HazardDef[]): HazardDoubt | null {
  try {
    const hit = hazardHit(command, hazards);
    if (hit !== null) return { part: hit.words.join(' '), why: null };
    const unread = firstUnread(command, hazards)?.text;
    if (unread !== undefined) return { part: unread, why: null };
    // The checks `firstUnread` lacks: a word the shell fills in after a program with hazard forms,
    // a wrapper or feeder in front of one, a parse that is uncertain, and eval's text.
    const why = unreadableHazard(command, hazards);
    return why === null ? null : { part: command, why };
  } catch (cause) {
    if (isTooDeep(cause)) return { part: command, why: null };
    throw cause;
  }
}

/** How much of a command an ask's words quote. */
const QUOTED_COMMAND_MAX = 120;

/** A command for an ask's words: its first line, cut when long and said to be. The card shows all of it. */
function quoted(command: string): string {
  const [first = ''] = command.split('\n');
  const shown = clipText(first, QUOTED_COMMAND_MAX);
  return shown === command ? `"${command}"` : `"${shown}" (cut short)`;
}

/** What an unattended lane is told of a docker call while the project has Docker off. */
export const DOCKER_OFF = 'Docker is off for this project. Turning it on is Settings › Sandbox.';

const DOCKER_PROGRAMS: ReadonlySet<string> = new Set(['docker', 'docker-compose', 'podman']);

/** A Bash or Monitor command with a segment whose program is docker, docker-compose or podman. */
function callsDocker(input: GuardInput): boolean {
  if (input.toolName !== 'Bash' && input.toolName !== 'Monitor') return false;
  const command = stringField(input.toolInput, 'command');
  if (command === null) return false;
  try {
    return splitCommand(command).some((segment) => {
      const program = stripCommandPrefixes(segment.words, { lookThroughRunners: true })[0]
        ?.split('/')
        .at(-1);
      return program !== undefined && DOCKER_PROGRAMS.has(program);
    });
  } catch {
    return false;
  }
}

/** Why a call goes to the broker, and which kind of ask it is. */
interface BrokerAsk {
  readonly kind: AskKind;
  readonly reason: string;
}

const EDITOR_CONFIG_DIRS: ReadonlySet<string> = new Set(['.vscode', '.idea']);
const namesEditorConfig = (path: string): boolean =>
  path.split('/').some((part) => EDITOR_CONFIG_DIRS.has(foldPathCase(part)));

/**
 * Which of Claude Code's protected paths a write asks about: editor config the builder's editor
 * runs, a file outside the checkout (a home rc file), or the checkout's own agent config. Inside is
 * where the path resolves on every reading, links and `..` followed, never how it is spelled; a path
 * that can't be resolved is outside.
 */
function protectedWriteKind(path: string, repoPath: string): AskKind {
  const where = resolveInRepoReadings(repoPath, path);
  if (namesEditorConfig(path) || (where.inside && where.rels.some(namesEditorConfig)))
    return AskKind.EditorConfigWrite;
  return where.inside ? AskKind.ConfigWrite : AskKind.HomeRcWrite;
}

/**
 * Why a call the guard allows must still reach 10db's permission broker, or null when Claude Code's
 * permission mode may decide it.
 */
function brokerAsk(input: GuardInput, onlyReads: boolean): BrokerAsk | null {
  // A rule the guard hands to a judge that runs. Only shell rules read the text, so none names git or sudo.
  const handedToJudge = (rule: JudgedRule): boolean =>
    !judgedRuleApplies(rule, {
      judge: input.judge,
      coveredByAllowRule: input.coveredByAllowRule,
      namesGit: false,
      namesSudo: false,
    });
  // The web goes to a judge that runs, and only while the project's Web switch is on. MCP calls
  // stay with the broker under every judge (nothing yet shows the classifier judging them), except a
  // read of the builder's own Linear, which the guard settles below.
  if (input.linearRead === true && input.toolName.startsWith('mcp__')) return null;
  if (
    WEB_TOOLS.has(input.toolName) &&
    input.webOn === true &&
    handedToJudge(JudgedRule.OutOfProxyTool)
  )
    return null;
  const judged = BROKER_JUDGES[input.toolName];
  if (judged !== undefined) return { kind: AskKind.WebOrMcp, reason: judged };
  if (actsOutsideSandboxProxy(input.toolName)) {
    return {
      kind: AskKind.WebOrMcp,
      reason: `${input.toolName} acts outside the sandbox's network proxy; 10db judges every call.`,
    };
  }
  if (
    !CLASSIFIER_TOOLS.has(input.toolName) &&
    !input.toolName.startsWith('mcp__10db__') &&
    !(CLAUDE_TOOLS_REVIEWED.tools.has(input.toolName) && handedToJudge(JudgedRule.ReviewedTool))
  ) {
    return {
      kind: AskKind.UnknownTool,
      reason: `${input.toolName} is not a tool the classifier may decide for a lane; 10db judges it.`,
    };
  }
  if (input.fileAccess !== undefined) {
    if (READ_FAMILY.has(input.toolName)) {
      const asked = input.fileAccess.readAsk(input.toolName, input.toolInput, input.cwd);
      if (asked === null) return null;
      return {
        kind: asked.secret === true ? AskKind.SecretRead : AskKind.ReadOutside,
        reason: asked.reason,
      };
    }
    if (isEditTool(input.toolName)) {
      const path = editPathOf(input.toolName, input.toolInput);
      if (path === null)
        return { kind: AskKind.UnreadEditPath, reason: 'The path of this edit could not be read.' };
      const asked = input.fileAccess.writeAsk(path);
      return asked === null
        ? null
        : { kind: protectedWriteKind(path, input.repoPath), reason: asked };
    }
  }
  let socketJudged = false;
  if (input.toolName === 'Monitor') {
    const keys = Object.keys(ToolInputRecord.safeParse(input.toolInput).data ?? { '': 0 });
    if (!keys.every((key) => MONITOR_INPUT_KEYS.has(key))) {
      // A socket reaches its host from Claude Code's own process, as WebFetch does, so it goes to a
      // judge only while the Web switch is on.
      if (input.webOn !== true || !handedToJudge(JudgedRule.MonitorSocket)) {
        return {
          kind: AskKind.MonitorSocket,
          reason:
            'Monitor carries an input beyond its command (a WebSocket opens from Claude Code itself); 10db judges it.',
        };
      }
      socketJudged = true;
    }
  } else if (input.toolName !== 'Bash') return null;
  const command = stringField(input.toolInput, 'command');
  if (command === null) {
    // A Monitor that only opens a socket has no command to read; the judge that took the socket sees it.
    return input.toolName === 'Monitor' && !socketJudged
      ? { kind: AskKind.MonitorNoCommand, reason: 'Monitor carried no command to read.' }
      : null;
  }
  // A background call never blocks the lane, so a loop with no end holds a core while it goes on.
  // A Monitor command always runs beside the lane.
  const background =
    input.toolName === 'Monitor' ||
    runsInBackground(ToolInputRecord.safeParse(input.toolInput).data ?? {});
  if (startsEndlessBackgroundLoop(command, { background })) {
    return {
      kind: AskKind.EndlessLoop,
      reason: `"${command}" starts something that never ends in the background, so the builder is asked.`,
    };
  }
  const unclaimed = input.hazards.filter(
    (hazard) =>
      hazard.commands.length > 0 &&
      !input.claims.some((c) => c.kind === ClaimKind.Hazard && c.name === hazard.name),
  );
  // A line made only of read-only commands names no program outside that closed set, so none of
  // them is a hazard, however a word such as `"[v]itest"` looks to the scanner.
  if (unclaimed.length === 0 || onlyReads) return null;
  const doubt = mayRunHazard(command, unclaimed);
  if (doubt === null) return null;
  const { part, why } = doubt;
  const names = unclaimed.map((hazard) => `"${hazard.name}"`).join(', ');
  return {
    kind: AskKind.UnreadHazard,
    reason: `10db can't read whether ${quoted(part)} runs a hazard this task hasn't claimed (${names}), so the builder is asked.${why === null ? '' : ` ${why}`} Spell the command out in plain words, or claim the hazard first.`,
  };
}

const READS_ONLY =
  'Every part of this command only reads (decisions/2026-11-03-a-lane-runs-read-only-commands-without-a-card.md).';

const LINEAR_READ =
  "A read of the builder's own Linear: it sends Linear only the ids and filters it names (decisions/2026-11-25-a-lanes-linear-reads-run-settled.md).";

const OWN_PICTURE =
  "A picture pasted into this task's thread is the session's to read (Workbench spec §13).";

/** Whether the call is a Read of a picture pasted into the session's own task. */
function readsOwnPicture(input: GuardInput): boolean {
  if (input.toolName !== 'Read' || input.ownSession?.filesDir === undefined) return false;
  const file = stringField(input.toolInput, 'file_path');
  const from = input.cwd !== undefined && isAbsolute(input.cwd) ? input.cwd : input.repoPath;
  return file !== null && isOwnFile(input.ownSession.filesDir, file, from);
}

/** A word longer than this is not split into the paths it may hold; the call keeps today's judgement. */
const MAX_OPTION_WORD = 256;

/**
 * The paths a word may name, or null for a word too long to split. A plain word is one path. A long
 * option names one only after its `=`. A short option's value may be attached (`-f/x`, `-nf/x`,
 * `-A3`) and the guard knows no program's options, so every tail of the word counts as a path: a
 * letter or two judged as a relative path is harmless, and none is missed.
 */
function pathsOf(word: string): string[] | null {
  if (word.startsWith('--')) {
    const value = /^--[A-Za-z][\w-]*=(.*)$/s.exec(word)?.[1];
    return value === undefined ? [] : [value];
  }
  if (!word.startsWith('-') || word.length === 1) return [word];
  if (word.length > MAX_OPTION_WORD) return null;
  const paths: string[] = [];
  for (let at = 1; at < word.length; at += 1) paths.push(word.slice(at));
  return paths;
}

/**
 * Whether a read of `real` may reach a device that yields bytes forever: it is one, or a directory
 * that holds one (`/dev`, and `/` above it), which a recursive read walks into.
 */
function holdsEndlessFile(real: string): boolean {
  const dir = real.endsWith('/') ? real : `${real}/`;
  for (const file of ENDLESS_FILES) if (file === real || file.startsWith(dir)) return true;
  return false;
}

/**
 * A device that yields bytes forever, or a tree holding one: a foreground read spins until the Bash
 * timeout. The path is read from the command's working directory (the hook's `cwd`, which an earlier call's `cd` may have moved off the lane's copy) as the kernel
 * opens it, links followed, and with `..` collapsed as text first; either reading naming one counts,
 * and so does a path that has no single real path, so a spelling is never a way past it.
 */
function isEndlessFile(path: string, cwd: string): boolean {
  if (holdsEndlessFile(posix.normalize(path))) return true;
  try {
    const { paths, complete } = realPathReadings(joinedAsWritten(resolve(cwd), path));
    return !complete || paths.some(holdsEndlessFile);
  } catch {
    // A relative `cwd` can't be resolved once the daemon's own directory is gone.
    return true;
  }
}

/**
 * Whether a line of read-only commands (`laneReadOnlyWords`' segments) reads a file that never ends.
 * Each word is read from where its command runs: `cwd`, moved by every `cd` before it on the line.
 */
export function readsEndlessFile(segments: readonly (readonly string[])[], cwd: string): boolean {
  let at = cwd;
  for (const [cmd = '', ...args] of segments) {
    if (cmd === 'cd') {
      const to = args.find((word) => !word.startsWith('-'));
      // A bare `cd` goes home and `cd -` goes back: neither is a directory this can follow.
      if (to === undefined || to.startsWith('~')) return true;
      at = resolve(at, to);
      continue;
    }
    for (const word of fileWordsOf(cmd, args)) {
      const paths = pathsOf(word);
      if (paths === null) return true;
      if (paths.some((path) => path !== '' && isEndlessFile(path, at))) return true;
    }
  }
  return false;
}

/**
 * Whether a sandboxed lane's Bash command is made only of read-only commands and names no path a
 * lane may never read. It has no `cd` (a relative path would then mean another directory; one from
 * an earlier call is already in the hook's `cwd`, which every relative word is judged from) and
 * every word that may name a file (`fileWordsOf`: all but a sed script) is judged as a path the
 * way the file tools' reads are, so a secret file, a protected directory and a search over one stay
 * with today's judgement. A path outside the paths a lane may
 * read without asking is not judged here: the sandbox's read policy confines Bash to the paths it
 * lists, so a read outside them fails inside the sandbox whatever the classifier thinks.
 */
function onlyReads(input: GuardInput): boolean {
  if (input.toolName !== 'Bash' || input.fileAccess === undefined) return false;
  const command = stringField(input.toolInput, 'command');
  if (command === null) return false;
  const segments = laneReadOnlyWords(command);
  if (segments === null) return false;
  // Where the call really runs: an earlier call's `cd` carries into this one. A directory the hook
  // did not give as an absolute path is one a relative word cannot be judged from.
  const cwd = input.cwd ?? input.repoPath;
  if (!isAbsolute(cwd)) return false;
  const moved = resolve(cwd) !== resolve(input.repoPath);
  try {
    for (const [cmd = '', ...args] of segments) {
      if (cmd === 'cd') return false;
      for (const word of fileWordsOf(cmd, args)) {
        if (word === '') continue;
        const paths = pathsOf(word);
        if (paths === null) return false;
        for (const path of paths) {
          if (path === '' || path.startsWith('~') || isEndlessFile(path, cwd)) return false;
          // The file-access judge reads a relative path from the copy's root, so away from it the
          // word is joined to the directory first (not collapsed: `..` after a link means something).
          const judged = moved && !isAbsolute(path) ? `${cwd}${sep}${path}` : path;
          if (input.fileAccess.read('LS', { path: judged }) !== 'ok') return false;
        }
      }
    }
  } catch {
    return false;
  }
  return true;
}

/**
 * The PreToolUse hook's answer for a managed session: the guard's verdict, and `ask` for a call it
 * allows that 10db's permission broker must still see: a command that may run a hazard the task
 * hasn't claimed, which only the broker can card, and the tools that reach a host outside the
 * sandbox. An `ask` sends the call to `canUseTool` whatever an allow rule says, so neither an allow
 * rule nor auto mode's classifier approves it first; in default mode those calls reach the broker
 * anyway. A command that brings its own host list is refused, or, in a chat (`hostListed`), asked
 * about when it names a host the project does not list. A list the project covers changes nothing:
 * the command is still judged.
 */
export function judgePreToolUse(input: GuardInput): GuardVerdict {
  const verdict = judgeToolUse(input);
  if (verdict.decision !== 'allow') return verdict;
  // Unattended, a docker call while the project has Docker off is a skip the item lists;
  // attended, the kernel refuses it as before.
  if (input.attended === false && input.dockerOn !== true && callsDocker(input))
    return {
      decision: 'deny',
      reason: DOCKER_OFF,
      rule: 'docker_off',
    };
  const hosts = HOST_LIST_TOOLS.has(input.toolName) ? hostListOf(input.toolInput) : [];
  if (hosts.length > 0) {
    const { hostListed } = input;
    if (hostListed === undefined) return { decision: 'deny', reason: HOST_LIST_REFUSED };
    const unlisted = hosts.some((entry) => {
      const host = listedHostName(entry);
      return host === null || !hostListed(host);
    });
    if (unlisted) return { decision: 'ask', reason: UNLISTED_HOST };
  }
  const reads = onlyReads(input);
  const asked = brokerAsk(input, reads);
  if (asked !== null) return { decision: 'ask', reason: asked.reason, kind: asked.kind };
  if (input.linearRead === true && input.toolName.startsWith('mcp__'))
    return { decision: 'allow', settled: LINEAR_READ };
  // The judge opened it, and the data directory holds it: no allow rule or classifier reaches it.
  if (readsOwnPicture(input)) return { decision: 'allow', settled: OWN_PICTURE };
  // On 10db's judge a read-only line is a bare allow: the fast path, which knows the secret names and
  // a recursive search, decides it, and the model after it.
  return reads && input.judge !== JudgeKind.Tendb
    ? { decision: 'allow', settled: READS_ONLY }
    : verdict;
}
