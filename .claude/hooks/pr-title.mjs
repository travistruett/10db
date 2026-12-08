#!/usr/bin/env node
// PreToolUse hook for Bash: lints the title of `gh pr create` and `gh pr edit` with this
// repository's commitlint config, so a title the pr-title workflow would reject is fixed before
// GitHub sees it. It denies only a title it can read and commitlint rejects. Everything else runs,
// because the workflow still checks every pull request.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../..');
const COMMITLINT = join(ROOT, 'node_modules/@commitlint/cli/cli.js');

const SUBCOMMANDS = new Set(['create', 'new', 'edit']);
// The flags of `gh pr create` and `gh pr edit` that take no value; every other flag takes one.
const BOOLEAN_LONG = new Set([
  '--draft',
  '--dry-run',
  '--editor',
  '--fill',
  '--fill-first',
  '--fill-verbose',
  '--help',
  '--no-maintainer-edit',
  '--remove-milestone',
  '--web',
]);
const BOOLEAN_SHORT = new Set(['d', 'e', 'f', 'w']);
// Words that can stand before the command they run.
const PREFIXES = new Set(
  '! { command do elif else env exec if nohup then time until while'.split(' '),
);
const ANSI_ESCAPES = { n: '\n', t: '\t', '\\': '\\', "'": "'", '"': '"' };

/**
 * Splits a shell command into its simple commands, those inside substitutions included. A word is
 * `{ text, computed }`: `computed` means the shell works part of it out, so `text` is not all of
 * it. Throws on anything left unterminated.
 */
function simpleCommands(source) {
  const commands = [];
  let at = 0;

  const unterminated = () => new SyntaxError('unterminated shell command');

  /** Moves past the next `close`, returning what stood before it. */
  function until(close) {
    const end = source.indexOf(close, at);
    if (end < 0) throw unterminated();
    const inside = source.slice(at, end);
    at = end + close.length;
    return inside;
  }

  /** Moves past the bracket that matches one already read. */
  function balanced(open, close) {
    for (let depth = 1; depth > 0; at += 1) {
      if (at >= source.length) throw unterminated();
      if (source[at] === open) depth += 1;
      if (source[at] === close) depth -= 1;
    }
  }

  function dollar(word) {
    const next = source[at + 1] ?? '';
    if (source.startsWith('$((', at)) {
      at += 2;
      balanced('(', ')');
    } else if (next === '(') {
      at += 2;
      list(true);
    } else if (next === '{') {
      at += 2;
      balanced('{', '}');
    } else if (/[A-Za-z0-9_@*#?$!-]/.test(next)) {
      at += 2;
      while (/[A-Za-z_]/.test(next) && /\w/.test(source[at] ?? '')) at += 1;
    } else {
      word.text += '$';
      at += 1;
      return;
    }
    word.computed = true;
  }

  function backticks(word) {
    at += 1;
    let inside = '';
    while (source[at] !== '`') {
      if (at >= source.length) throw unterminated();
      if (source[at] === '\\') at += 1;
      inside += source[at] ?? '';
      at += 1;
    }
    at += 1;
    commands.push(...simpleCommands(inside));
    word.computed = true;
  }

  function doubleQuoted(word) {
    at += 1;
    while (source[at] !== '"') {
      const char = source[at];
      if (char === undefined) throw unterminated();
      if (char === '\\' && '$`"\\\n'.includes(source[at + 1] ?? ' ')) {
        if (source[at + 1] !== '\n') word.text += source[at + 1];
        at += 2;
      } else if (char === '$') {
        dollar(word);
      } else if (char === '`') {
        backticks(word);
      } else {
        word.text += char;
        at += 1;
      }
    }
    at += 1;
  }

  function ansiQuoted(word) {
    at += 2;
    while (source[at] !== "'") {
      const char = source[at];
      if (char === undefined) throw unterminated();
      if (char === '\\') {
        const escaped = ANSI_ESCAPES[source[at + 1]];
        if (escaped === undefined) word.computed = true;
        word.text += escaped ?? '';
        at += 2;
      } else {
        word.text += char;
        at += 1;
      }
    }
    at += 1;
  }

  /** Reads commands to the end, or to the `)` that closes a substitution when `nested`. */
  function list(nested) {
    let words = [];
    let word = null;
    // What the next word is, when it is not an argument: a redirect's target or a heredoc's end.
    let pending = null;
    const heredocs = [];
    let depth = 0;

    const current = () => (word ??= { text: '', computed: false });
    function endWord() {
      if (word === null) return;
      if (pending === null) words.push(word);
      else if (pending !== 'target') heredocs.push({ end: word.text, tabs: pending === '<<-' });
      word = null;
      pending = null;
    }
    function endCommand() {
      endWord();
      if (words.length > 0) commands.push(words);
      words = [];
    }
    function skipHeredocs() {
      for (const { end, tabs } of heredocs.splice(0)) {
        let line;
        do {
          if (at >= source.length) throw unterminated();
          const newline = source.indexOf('\n', at);
          const stop = newline < 0 ? source.length : newline;
          line = source.slice(at, stop);
          at = stop + 1;
        } while ((tabs ? line.replace(/^\t+/, '') : line) !== end);
      }
    }

    while (at < source.length) {
      const char = source[at];
      const next = source[at + 1];
      if (char === ' ' || char === '\t') {
        endWord();
        at += 1;
      } else if (char === '\n') {
        endCommand();
        at += 1;
        skipHeredocs();
      } else if (char === '#' && word === null) {
        const newline = source.indexOf('\n', at);
        at = newline < 0 ? source.length : newline;
      } else if (char === '\\') {
        // A backslash before a newline joins the lines.
        if (next !== '\n') current().text += next ?? '';
        at += 2;
      } else if (char === "'") {
        at += 1;
        current().text += until("'");
      } else if (char === '"') {
        doubleQuoted(current());
      } else if (char === '$' && next === "'") {
        ansiQuoted(current());
      } else if (char === '$') {
        dollar(current());
      } else if (char === '`') {
        backticks(current());
      } else if ((char === '<' || char === '>') && next === '(') {
        at += 2;
        list(true);
        current().computed = true;
      } else if (char === '<' || char === '>' || (char === '&' && next === '>')) {
        // Digits right against a redirect name its file descriptor, not an argument.
        if (word !== null && /^\d+$/.test(word.text)) word = null;
        endWord();
        const [operator] = /^(<<<|<<-|<<|&>>|&>|>>|>&|>\||<&|<>|<|>)/.exec(
          source.slice(at, at + 3),
        );
        pending = operator === '<<' || operator === '<<-' ? operator : 'target';
        at += operator.length;
      } else if (';&|()'.includes(char)) {
        endCommand();
        at += 1;
        if (char === '(') depth += 1;
        if (char === ')') {
          if (nested && depth === 0) return;
          depth -= 1;
        }
      } else {
        current().text += char;
        at += 1;
      }
    }
    if (nested || heredocs.length > 0) throw unterminated();
    endCommand();
  }

  list(false);
  return commands;
}

/** The program a simple command runs, its arguments, and the words that stand before it. */
function invocation(words) {
  let start = 0;
  while (
    start < words.length &&
    (PREFIXES.has(words[start].text) || /^[A-Za-z_]\w*\+?=/.test(words[start].text))
  ) {
    start += 1;
  }
  const [program, ...args] = words.slice(start);
  const before = words.slice(0, start);
  return { program: program === undefined ? '' : basename(program.text), args, before };
}

/** The repository these words set `GH_REPO` to, or null. */
function ghRepo(words) {
  const word = words.findLast(({ text }) => text.startsWith('GH_REPO='));
  return word ? { text: word.text.slice('GH_REPO='.length), computed: word.computed } : null;
}

/** Where `cd`, `pushd` or `popd` leaves the shell, or null when the command doesn't say. */
function changeDirectory(from, program, args) {
  if (program !== 'cd') return null;
  const target = args.find((arg) => arg.computed || !['--', '-L', '-P'].includes(arg.text));
  if (target === undefined) return homedir();
  if (target.computed || target.text === '-') return null;
  const path = target.text.replace(/^~(?=\/|$)/, homedir());
  if (path.startsWith('~')) return null;
  if (isAbsolute(path)) return path;
  return from === null ? null : resolve(from, path);
}

/** The title and repository a `gh pr create` or `gh pr edit` names, or null for any other call. */
function pullRequestCall(args) {
  const positionals = [];
  const named = { title: null, repo: null };
  for (let i = 0; i < args.length; i += 1) {
    const { text, computed } = args[i];
    if (text === '--') break;
    let flag;
    let attached;
    if (text.startsWith('--')) {
      const equals = text.indexOf('=');
      flag = equals < 0 ? text : text.slice(0, equals);
      if (BOOLEAN_LONG.has(flag)) continue;
      if (equals >= 0) attached = text.slice(equals + 1);
    } else if (text.startsWith('-') && text.length > 1) {
      let letter = 1;
      while (BOOLEAN_SHORT.has(text[letter])) letter += 1;
      if (letter === text.length) continue;
      flag = `-${text[letter]}`;
      const rest = text.slice(letter + 1);
      if (rest !== '' || computed) attached = rest.replace(/^=/, '');
    } else {
      positionals.push(text);
      continue;
    }
    const value = attached === undefined ? args[(i += 1)] : { text: attached, computed };
    if (flag === '--title' || flag === '-t') named.title = value ?? null;
    if (flag === '--repo' || flag === '-R') named.repo = value ?? null;
  }
  if (positionals[0] !== 'pr' || !SUBCOMMANDS.has(positionals[1])) return null;
  // A pull request named by its URL belongs to that repository, whatever else the command says.
  const url = /^https?:\/\/[^/]+\/[^/]+\/([^/]+)\/pull\//.exec(positionals[2] ?? '');
  if (url) named.repo = { text: url[1], computed: false };
  return named;
}

function packageName(directory) {
  try {
    return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')).name;
  } catch {
    return undefined;
  }
}

/** Whether `directory` lies in a checkout of some other project, whose title rules are unknown. */
function inAnotherProject(directory) {
  for (let at = directory; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return packageName(at) !== packageName(ROOT);
    if (dirname(at) === at) return false;
  }
}

/** The titles the command would give this project's pull requests. */
function titles(command, cwd) {
  const found = [];
  // Null once the command moves somewhere the hook can't follow.
  let directory = cwd;
  let exported = process.env.GH_REPO ? { text: process.env.GH_REPO, computed: false } : null;
  for (const words of simpleCommands(command)) {
    const { program, args, before } = invocation(words);
    if (['cd', 'pushd', 'popd'].includes(program)) {
      directory = changeDirectory(directory, program, args);
    }
    if (program === 'export') exported = ghRepo(args) ?? exported;
    if (program !== 'gh') continue;
    const call = pullRequestCall(args);
    if (call === null || call.title === null || call.title.computed) continue;
    const repo = call.repo ?? ghRepo(before) ?? exported;
    const elsewhere =
      repo === null
        ? directory === null || inAnotherProject(directory)
        : repo.computed || basename(repo.text) !== packageName(ROOT);
    if (!elsewhere) found.push(call.title.text);
  }
  return found;
}

/** commitlint's complaints about a title, linted as the pr-title workflow lints it. */
function problems(title) {
  const { status, stdout } = spawnSync(process.execPath, [COMMITLINT, '--color=false'], {
    cwd: ROOT,
    input: `${title}\n`,
    encoding: 'utf8',
    timeout: 30_000,
  });
  if (status === 0) return [];
  const lines = (stdout ?? '').split('\n').filter((line) => line.startsWith('✖'));
  // Without a named rule commitlint itself broke, which says nothing about the title.
  return lines.some((line) => /\[[a-z-]+\]$/.test(line)) ? lines : [];
}

function main() {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const command = input?.tool_input?.command;
  if (input?.tool_name !== 'Bash' || typeof command !== 'string') return;
  for (const title of titles(command, typeof input.cwd === 'string' ? input.cwd : ROOT)) {
    const found = problems(title);
    if (found.length === 0) continue;
    const reason = [
      `commitlint rejects this pull request title (${title.length} characters), as the pr-title workflow would:`,
      ...found,
      `Title: ${title}`,
      'Fix the title and run the command again.',
    ].join('\n');
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: reason,
        },
      }),
    );
    return;
  }
}

try {
  main();
} catch {
  // A command the hook cannot parse runs; the pr-title workflow is the backstop.
}
