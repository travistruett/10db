import type { OutboundHit } from '@10db/contracts';

interface OutboundPattern {
  readonly name: string;
  readonly pattern: RegExp;
  /** A hold stops the send until the builder edits the text; a warning only shows on the preview. */
  readonly severity: 'hold' | 'warn';
}

// A path: a known source root, a relative file with an extension, or an absolute path of two or more parts.
// Product text is full of slashes ("and/or", "24/7", dates), so a bare `a/b` is not one.
const KNOWN_ROOT =
  /(?<![\w/.-])(?:\.{1,2}\/)?(?:src|apps|packages|lib|app|test|tests|docs|node_modules)\/[\w.@-]+(?:\/[\w.@-]+)*/;
const FILE_WITH_EXTENSION =
  /(?<![\w/:.-])(?:\.{0,2}\/)?[\w.@-]+(?:\/[\w.@-]+)*\/[\w@-]+\.[A-Za-z][A-Za-z0-9]{0,4}\b/;
const ABSOLUTE_PATH = /(?<![\w/:.-])\/[\w.@-]+(?:\/[\w.@-]+)+/;

// A password given as a flag. A masker replaces the whole match, so what comes before the value is a
// lookbehind and the command stays readable. The value is a shell word: a quoted part is taken whole, and
// closing punctuation alone ("run `mysql -p`.") is not one.
const FLAG_VALUE = /(?!["'),.;:]*(?:\s|$))(?:"[^"\n]*"|'[^'\n]*'|[^\s`])+/;
// Only these programs take a password glued to -p; elsewhere it is a port, a path or "make parents". A
// port mapping is passed over, since `docker run` may name a mysql container.
const GLUED_PASSWORD = /(?<=\b(?:mysql|mariadb|sshpass)[^\n]*[\s"',]-p)(?!\d+:\d+(?![^\s"'`]))/;
// Only curl's -u is a user with a password; docker's is a user and group. The user is masked too, as an API
// key is often given there.
const CURL_USER =
  /(?=\S)(?<=\bcurl\b[^\n]*\s(?:-[A-Za-z]{0,8}u[ \t]*|--(?:proxy-)?user(?:[ \t]+|=)))(?=\S*:)/;
// A flag named for a secret with its value as the next word; `=` is `credential_assignment`'s. Another flag
// is not a value, nor is the word that follows when a sentence is about the flag.
const LONG_FLAG =
  /(?=\S)(?<=(?<![\w-])--(?!no-)(?:[A-Za-z0-9]+[-_])*(?:password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key)[ \t]+)(?!-)(?!(?:flag|option|argument|is|and|or)(?:[\s.,;)]|$))/;

/** What must not leave the laptop unreviewed, and what only deserves a second look. One row per pattern. */
export const OUTBOUND_PATTERNS: readonly OutboundPattern[] = [
  { name: 'private_key', pattern: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/, severity: 'hold' },
  { name: 'aws_access_key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, severity: 'hold' },
  {
    name: 'github_token',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})/,
    severity: 'hold',
  },
  {
    name: 'slack_token',
    pattern: /\b(?:xox[abposr]-[A-Za-z0-9-]{10,}|xapp-[A-Za-z0-9-]{10,})/,
    severity: 'hold',
  },
  { name: 'anthropic_key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/, severity: 'hold' },
  {
    name: 'openai_key',
    pattern: /(?<![A-Za-z0-9])sk-(?!ant-)[A-Za-z0-9_-]{20,}/,
    severity: 'hold',
  },
  {
    // The keys of services a project's settings page may show: Stripe, Google, Linear and GitLab.
    name: 'service_key',
    pattern:
      /(?<![A-Za-z0-9])(?:(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9+/=]{24,}|AIza[A-Za-z0-9_-]{35}|lin_api_[A-Za-z0-9]{32,}|glpat-[A-Za-z0-9_-]{20,})/,
    severity: 'hold',
  },
  {
    name: 'jwt',
    pattern: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/,
    severity: 'hold',
  },
  {
    name: 'credential_assignment',
    pattern:
      /(?<![A-Za-z0-9])(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)\s*=\s*\S+/i,
    severity: 'hold',
  },
  {
    // Case-sensitive, unlike the row above: mysql's -p is its password and -P its port.
    name: 'credential_flag',
    pattern: new RegExp(
      `(?:${[GLUED_PASSWORD, CURL_USER, LONG_FLAG].map((r) => r.source).join('|')})${FLAG_VALUE.source}`,
    ),
    severity: 'hold',
  },
  {
    name: 'url',
    pattern: /\b(?:https?|ftp|wss?):\/\/\S+|\bwww\.[A-Za-z0-9-]+\.[A-Za-z]{2,}/i,
    severity: 'hold',
  },
  { name: 'code_block', pattern: /```/, severity: 'hold' },
  {
    name: 'file_path',
    pattern: new RegExp(
      [KNOWN_ROOT, FILE_WITH_EXTENSION, ABSOLUTE_PATH].map((r) => r.source).join('|'),
    ),
    severity: 'warn',
  },
];

/** The `hold` patterns that are secrets: every hold except `url` and `code_block`. */
export const SECRET_PATTERN_NAMES: readonly string[] = OUTBOUND_PATTERNS.filter(
  (p) => p.severity === 'hold' && p.name !== 'url' && p.name !== 'code_block',
).map((p) => p.name);

/**
 * The patterns a drafted message hits, one hit per pattern per line, in line order. A hit names the
 * pattern and the line and never repeats what matched, so a secret is not copied into a card.
 */
export function scanOutbound(text: string): OutboundHit[] {
  const hits: OutboundHit[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    for (const { name, pattern, severity } of OUTBOUND_PATTERNS) {
      if (pattern.test(line)) hits.push({ pattern: name, line: index + 1, severity });
    }
  });
  return hits;
}

/** `a` with every hit of `b` for a pattern it does not already name. */
export function mergeHits(a: readonly OutboundHit[], b: readonly OutboundHit[]): OutboundHit[] {
  const merged = [...a];
  for (const hit of b) if (!merged.some((h) => h.pattern === hit.pattern)) merged.push(hit);
  return merged;
}
