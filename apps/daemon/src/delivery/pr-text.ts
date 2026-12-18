import {
  MeasurementField,
  MeasurementKind,
  WorkstreamState,
  type BatchId,
  type MeasurementRecord,
  type WatchpointHitsDto,
} from '@10db/contracts';
import { definitionReason } from '../evals';
import { fillTemplate } from './pr-template';

/** Conventional Commits' longest header, as this repo's commitlint and `config-conventional` set it. */
const MAX_HEADER = 100;

/** A title whose first word is fix, fixes or fixed. */
const FIX_TITLE = /^fix(?:es|ed)?\b/i;

/**
 * The Conventional Commit type and scope a pull request's title opens with: `fix` when every task is a
 * fix, otherwise `feat`, so a feature that carries its own review fixes is still a feature; the scope
 * when there is one.
 */
export function titlePrefix(
  tasks: readonly { readonly title: string }[],
  scope: string | null,
): string {
  const type =
    tasks.length > 0 && tasks.every((task) => FIX_TITLE.test(task.title.trim())) ? 'fix' : 'feat';
  return scope === null ? type : `${type}(${scope})`;
}

/**
 * What a pass's pull request title says it changed: the first sentence of the first signed-off page's
 * first reply, which names the change in the agent's words, with the other pages' labels when there are
 * more; the pass's name when no page left a reply. The title becomes the squash commit on the base.
 */
export function passPrSubject(
  pages: readonly { readonly title: string; readonly summary: string | null }[],
  passName: string,
): string {
  const first = pages.find((page) => page.summary !== null);
  // The reply is markdown: its first line of prose, past any heading, without list marks or emphasis.
  const prose = first?.summary
    ?.split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '' && !line.startsWith('#'))
    ?.replace(/^([-*+>]|\d+\.)\s+/, '')
    .replace(/[`*]/g, '')
    .trim();
  if (prose === undefined || prose === '') return passName;
  const sentence = /^(.+?[.!?])(\s|$)/.exec(prose)?.[1] ?? prose;
  const others = pages.length - 1;
  return others === 0
    ? sentence
    : `${sentence.replace(/[.!?]+$/, '')}, and ${String(others)} more page${others === 1 ? '' : 's'}`;
}

/**
 * `<prefix>: <title>` as commitlint wants a header: the title's first letter lowercased, no trailing
 * full stop, and no longer than `MAX_HEADER`, cut at a word. A prefix too long to leave room is the
 * project's own and goes as written.
 */
export function prTitle(prefix: string, title: string): string {
  const trimmed = title.trim().replace(/\.+$/, '').trim() || title.trim();
  const subject = `${trimmed.charAt(0).toLowerCase()}${trimmed.slice(1)}`;
  const room = MAX_HEADER - prefix.length - 2;
  if (subject.length <= room || room < 1) return `${prefix}: ${subject}`;
  const space = subject.lastIndexOf(' ', room);
  const cut = (space > 0 ? subject.slice(0, space) : subject.slice(0, room))
    // A cut between the halves of a surrogate pair drops the stray half.
    .replace(/[\uD800-\uDBFF]$/, '')
    .replace(/[\s.]+$/, '');
  return `${prefix}: ${cut}`;
}

/**
 * What the pull request's title says its change is: the batch's title, unless the batch is named
 * after a task marked `noWork`. That is a task with no work in the pull request, however it got that
 * way: Ship without it left it out, it started over or was cancelled, or it was closed. The title
 * becomes the squash commit, so it must not name work the pull request doesn't contain; the first
 * task whose work is in it (a finished one first) stands in. With none left in, the batch's title is
 * all there is.
 */
export function prSubject(
  batchTitle: string,
  tasks: readonly {
    readonly title: string;
    readonly state: WorkstreamState;
    readonly noWork: boolean;
  }[],
): string {
  // The way prTitle reads a title: trimmed, without a trailing full stop, case aside.
  const key = (title: string): string => title.trim().replace(/\.+$/, '').trim().toLowerCase();
  const same = (a: string, b: string): boolean => key(a) === key(b);
  if (!tasks.some((t) => t.noWork && same(t.title, batchTitle))) return batchTitle;
  const kept = tasks.filter((t) => !t.noWork && !same(t.title, batchTitle));
  return (kept.find((t) => t.state === WorkstreamState.Done) ?? kept[0])?.title ?? batchTitle;
}

/** A commit message line that explains a pull request's unit tests over CI's budget. */
const TEST_BUDGET_LINE = /^Test-budget:[ \t]*\S/;

/** The line CI's budget check looks for, saying `reason` on one line. */
export function testBudgetLine(reason: string): string {
  return `Test-budget: ${reason.replace(/\s+/g, ' ').trim()}`;
}

/**
 * The `Test-budget: <reason>` lines of a lane's commit messages, trimmed, each once and in order.
 * CI fails a pull request that adds more unit tests than its budget unless the body has one.
 */
export function testBudgetLines(messages: readonly string[]): string[] {
  const lines = messages
    .flatMap((message) => message.split(/\r?\n/))
    .map((line) => line.trim())
    .filter((line) => TEST_BUDGET_LINE.test(line));
  return [...new Set(lines)];
}

/**
 * The body of a pull request that already exists, with those of `lines` it does not carry yet
 * added at its end; null when it carries them all. The rest of the body, which a person may have
 * edited, is kept as it is.
 */
export function bodyWithTestBudget(body: string, lines: readonly string[]): string | null {
  const have = new Set(body.split(/\r?\n/).map((line) => line.trim()));
  const missing = lines.filter((line) => !have.has(line));
  if (missing.length === 0) return null;
  return `${body.trimEnd()}\n\n${missing.join('\n')}\n`;
}

/** One task of the batch, as the PR body shows it. */
export interface PrBodyTask {
  readonly title: string;
  readonly description: string;
  readonly acceptanceCriteria: readonly string[];
  readonly state: WorkstreamState;
  /** The builder chose Ship without it: its commits were reverted, so its work is not in the pull request. */
  readonly leftOut?: boolean;
  /**
   * A run that did not finish (failed or cancelled) made commits that are on the pull request's branch. Without
   * it such a task has no work here, so the body does not explain it.
   */
  readonly commitsIn?: boolean;
}

/**
 * The PR body, built from records only (batch delivery spec §6). Its sections are the repo's pull
 * request template's when the repo has one; without one they are the two below, in that order.
 */
export function prBody(input: {
  readonly batch: { readonly id: BatchId };
  readonly tasks: readonly PrBodyTask[];
  /**
   * The project's gate command, or null when it has none; `precheck` is the pre-check command when
   * that ran on the Mac in place of the gate.
   */
  readonly gate: { readonly command: string | null; readonly precheck?: string | null };
  /** The CI run for the head that was pushed: its checks page for the commit. */
  readonly ci: { readonly repo: string; readonly sha: string };
  /** The repo's pull request template, or null when it has none. */
  readonly template: string | null;
  /** `testBudgetLines` of the batch's commits; each starts a line, which is what CI looks for. */
  readonly testBudget?: readonly string[];
  /** The watchpoints the batch's tasks hit, with the notes written about their files; none leaves the section out. */
  readonly watchpoints?: WatchpointHitsDto['hits'];
  /** The batch's criteria that ask for a measurement, with what was recorded; none leaves the section out. */
  readonly measurements?: readonly MeasuredCriterion[];
}): string {
  // The For you markers are always written, so a task that ships into this pull request later has a place to fill.
  const filled = fillTemplate(input.template, [
    { heading: 'What and why', text: whatAndWhy(input.tasks) },
    { heading: 'How it was checked', text: howChecked(input.gate, input.ci, input.tasks) },
  ]);
  const forYou = beforeHowChecked(filled, forYouSection(input.watchpoints ?? []));
  const measured = input.measurements ?? [];
  const body =
    measured.length > 0 ? beforeHowChecked(forYou, measurementsSection(measured)) : forYou;
  const budget = input.testBudget ?? [];
  const reasons = budget.length > 0 ? `\n\n${budget.join('\n')}` : '';
  return `${body}${reasons}\n\n---\n\nShipped by 10db, batch ${input.batch.id}\n`;
}

/** The pull request section for what the builder watches, and the markers a later task's ship replaces between. */
const FOR_YOU_HEADING = '## For you';
const HOW_CHECKED = '\n\n## How it was checked';
const FOR_YOU_START = '<!-- 10db:for-you -->';
const FOR_YOU_END = '<!-- /10db:for-you -->';

/** A path in code ticks, or JSON-quoted when it holds a control character that could break the line. */
const pathText = (path: string): string =>
  // oxlint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f]/.test(path) ? JSON.stringify(plain(path)) : `\`${plain(path)}\``;

/** A note's text with nothing that could close or open the markers' comments. */
const plain = (text: string): string => text.replaceAll('<!--', '<!- -').replaceAll('-->', '- ->');

/** The section placed before "How it was checked", or at the end when the body has no such section. */
function beforeHowChecked(body: string, section: string): string {
  const at = body.indexOf(HOW_CHECKED);
  return at < 0 ? `${body}\n\n${section}` : `${body.slice(0, at)}\n\n${section}${body.slice(at)}`;
}

/** `body` with the text from `from` through `to` replaced by `section`; null when it lacks those markers. */
function betweenMarkers(body: string, from: string, to: string, section: string): string | null {
  const start = body.indexOf(from);
  const end = body.indexOf(to, start + from.length);
  if (start < 0 || end < 0) return null;
  return `${body.slice(0, start)}${section}${body.slice(end + to.length)}`;
}

/**
 * The "For you" section's text: each watchpoint, its loudness, its files with the agent's reason, and the
 * reviewer's check as a quote, between the markers. With no hit the markers hold nothing, which renders as blank.
 */
export function forYouSection(hits: WatchpointHitsDto['hits']): string {
  if (hits.length === 0) return `${FOR_YOU_START}\n${FOR_YOU_END}`;
  const blocks = hits.map((hit) =>
    [
      `**${plain(hit.watchpoint.label)}** (${hit.watchpoint.loudness})`,
      ...hit.files.flatMap((file) => [
        `- ${pathText(file.path)}${file.added === null ? '' : ` (+${String(file.added)} −${String(file.removed ?? 0)})`}`,
        ...(file.evalDefinition === undefined
          ? []
          : [
              `  - Eval: ${plain(definitionReason(file.evalDefinition.changes, true, file.clipped))}`,
            ]),
        ...(file.agentNote === null ? [] : [`  - Agent: ${plain(file.agentNote)}`]),
        ...(file.reviewerNote === null ? [] : [`  > ${plain(file.reviewerNote)}`]),
      ]),
    ].join('\n'),
  );
  return [FOR_YOU_START, FOR_YOU_HEADING, ...blocks, FOR_YOU_END].join('\n\n');
}

/**
 * The body of a pull request that already exists, with the text between its For you markers replaced by
 * `section`; null when the body has no markers (someone removed them) or already says it.
 */
export function bodyWithForYou(body: string, section: string): string | null {
  const next = betweenMarkers(body, FOR_YOU_START, FOR_YOU_END, section);
  return next === body ? null : next;
}

const MEASUREMENTS_START = '<!-- 10db:measurements -->';
const MEASUREMENTS_END = '<!-- /10db:measurements -->';

/** The most characters of one recorded field the pull request carries. */
const MEASUREMENT_FIELD_CAP = 600;

/** A criterion that asks for a measurement, and what a session of its task recorded for it, if any did. */
export interface MeasuredCriterion {
  /** The task's title, shown when the criteria shown come from more than one task. */
  readonly task: string;
  readonly criterion: string;
  readonly record: MeasurementRecord | null;
  /** 10db times this one when the pull request merges, so no session's record stands for it. */
  readonly atLanding?: true;
}

/** A session's words on one line, unable to close the section's markers. */
const recorded = (text: string): string =>
  plain(text.replace(/\s*[\r\n]+\s*/g, '; ').slice(0, MEASUREMENT_FIELD_CAP));

function recordLines(record: MeasurementRecord | null): string[] {
  if (record === null) return ['- Not measured: no value was recorded'];
  switch (record.kind) {
    case MeasurementKind.Measured:
      return [
        `- ${MeasurementField.Values}: ${recorded(record.values)}`,
        `- ${MeasurementField.Method}: ${recorded(record.method)}`,
        `- ${MeasurementField.Where}: ${recorded(record.where)}`,
      ];
    case MeasurementKind.NotMeasured:
      return [`- ${MeasurementField.NotMeasured}: ${recorded(record.reason)}`];
    case MeasurementKind.Incomplete:
      return [`- ${MeasurementField.NotMeasured}: the record lacks ${record.missing.join(', ')}`];
  }
}

/**
 * The "Measurements" section: each criterion with its values, method and place, why there are none, or that 10db
 * measures it at landing.
 */
function measurementsSection(measured: readonly MeasuredCriterion[]): string {
  if (measured.length === 0) return `${MEASUREMENTS_START}\n${MEASUREMENTS_END}`;
  const severalTasks = new Set(measured.map((m) => m.task)).size > 1;
  const blocks = measured.map((m) =>
    [
      `**${recorded(m.criterion)}**${severalTasks ? ` (${recorded(m.task)})` : ''}`,
      ...(m.atLanding === true ? ['- Measured by 10db at landing'] : recordLines(m.record)),
    ].join('\n'),
  );
  const fromSessions = measured.some((m) => m.atLanding !== true);
  return [
    MEASUREMENTS_START,
    '## Measurements',
    ...(fromSessions ? ['As the sessions recorded them; 10db has not checked the numbers.'] : []),
    ...blocks,
    MEASUREMENTS_END,
  ].join('\n\n');
}

/**
 * The body of a pull request that already exists, saying what `measured` says now: between its markers, or added
 * before "How it was checked" when it has none, so a criterion is never left unsaid. Null when it already says it.
 */
export function bodyWithMeasurements(
  body: string,
  measured: readonly MeasuredCriterion[],
): string | null {
  const section = measurementsSection(measured);
  const next = betweenMarkers(body, MEASUREMENTS_START, MEASUREMENTS_END, section);
  if (next !== null) return next === body ? null : next;
  return measured.length === 0 ? null : beforeHowChecked(body, section);
}

const word = (state: WorkstreamState): string => state.toLowerCase();

/**
 * Each task with work in the pull request gets its description and criteria in full: they name the
 * decisions and open items the change rests on, which is the why a reviewer needs.
 */
function whatAndWhy(tasks: readonly PrBodyTask[]): string {
  // A task left out, or one that did not finish and committed nothing, has no work here to explain;
  // "Not done" names it.
  const blocks = tasks
    .filter((t) => t.leftOut !== true && (t.state === WorkstreamState.Done || t.commitsIn === true))
    .map((task) => {
      const parts = [`### ${task.title}`];
      if (task.description.trim() !== '') parts.push(task.description.trim());
      if (task.acceptanceCriteria.length > 0)
        parts.push(
          ['Acceptance criteria:', '', ...task.acceptanceCriteria.map((c) => `- ${c}`)].join('\n'),
        );
      return parts.join('\n\n');
    });
  // A finished run left out had its commits reverted and made none since: its work is not here.
  const notDone = tasks.filter((t) => t.state !== WorkstreamState.Done || t.leftOut === true);
  if (notDone.length > 0)
    blocks.push(
      [
        'Not done:',
        '',
        ...notDone.map((t) => {
          if (t.leftOut !== true)
            return t.commitsIn === true
              ? `- ${t.title} (${word(t.state)}, but its commits are in this pull request)`
              : `- ${t.title} (${word(t.state)})`;
          return t.state === WorkstreamState.Done
            ? `- ${t.title} (${word(t.state)}, but its commits were reverted and not restored, so it is left out of this pull request)`
            : `- ${t.title} (${word(t.state)}, left out of this pull request)`;
        }),
      ].join('\n'),
    );
  return blocks.join('\n\n');
}

/**
 * Links CI rather than the gate's exit code: the reviewer can open the run, and the gate already
 * passed to reach the push.
 */
function howChecked(
  gate: { readonly command: string | null; readonly precheck?: string | null },
  ci: { readonly repo: string; readonly sha: string },
  tasks: readonly PrBodyTask[],
): string {
  const url = `https://github.com/${ci.repo}/commit/${ci.sha}/checks`;
  const ciLine = `CI run for the pushed head: [${ci.sha.slice(0, 7)}](${url})`;
  if (gate.command === null) {
    // Only a task that finished was approved in 10db; a batch shipped with unfinished work was not.
    const approved = tasks.every((t) => t.state === WorkstreamState.Done && t.leftOut !== true);
    return [
      approved ? 'No gate command: each task was approved in 10db.' : 'No gate command.',
      '',
      ciLine,
    ].join('\n');
  }
  if (gate.precheck != null) {
    return [
      `Checked on the Mac: ${gate.precheck} (pre-check). GitHub's required checks decide.`,
      '',
      ciLine,
    ].join('\n');
  }
  return [
    'Gate, run on the branch before the push:',
    '',
    '```',
    gate.command,
    '```',
    '',
    `Checked on the Mac: ${gate.command} (gate).`,
    '',
    ciLine,
  ].join('\n');
}

/** How a Workbench pass's pull request was checked, as its body says (spec §8.3). */
export type PassPrCheck =
  | { readonly kind: 'none' }
  /** A project whose gate runs only in the folder: it runs at close, not on the pushed commit alone. */
  | { readonly kind: 'folder_at_close'; readonly command: string }
  | {
      readonly kind: 'scratch';
      readonly command: string;
      /** The pushed commit the gate read, and where it is: running, passed or failed. */
      readonly sha: string;
      /**
       * `not_run`: it was held back or stopped before it finished. `unknown`: no gate of the pass has
       * finished in this daemon's life (after a restart, or a gate that could not run).
       */
      readonly state: 'running' | 'passed' | 'failed' | 'not_run' | 'unknown';
    }
  /** The close's gate in the folder: it read the folder and its running stack, not the commit alone. */
  | {
      readonly kind: 'folder';
      readonly command: string;
      readonly passed: boolean;
      /** Files that differed from the tip when it ran: edits the builder left out. */
      readonly dirty: readonly string[];
    };

/**
 * A Workbench pass's pull request body (spec §5.4, §8.3): each signed-off page on one line, then how
 * the pass was checked and on what. Its sections are the repo's template's when it has one.
 */
export function passPrBody(input: {
  readonly pass: { readonly id: string; readonly name: string };
  /** The titles of the pages signed off, in the order they joined the pass. */
  readonly pages: readonly string[];
  readonly check: PassPrCheck;
  readonly ci: { readonly repo: string; readonly sha: string };
  readonly template: string | null;
  /** The one review read only the first part of a diff too long for it. */
  readonly reviewCut?: boolean;
}): string {
  const what = [
    `UI Workbench pass "${input.pass.name}": the pages signed off so far.`,
    '',
    ...(input.pages.length > 0 ? input.pages.map((title) => `- ${title}`) : ['- (none yet)']),
  ].join('\n');
  const body = fillTemplate(input.template, [
    { heading: 'What and why', text: what },
    {
      heading: 'How it was checked',
      text: [
        passChecked(input.check, input.ci),
        ...(input.reviewCut === true
          ? [
              '',
              'The review read only the first part of the diff, which was too long: the rest was not reviewed.',
            ]
          : []),
      ].join('\n'),
    },
  ]);
  return `${body}\n\n---\n\nOpened by 10db, UI Workbench pass ${input.pass.id}\n`;
}

function passChecked(
  check: PassPrCheck,
  ci: { readonly repo: string; readonly sha: string },
): string {
  const ciLine = `CI run for the pushed head: [${ci.sha.slice(0, 7)}](https://github.com/${ci.repo}/commit/${ci.sha}/checks)`;
  const lines = ((): string[] => {
    switch (check.kind) {
      case 'none':
        return ['No gate command: each page was signed off by the builder in 10db.'];
      case 'folder_at_close':
        return [
          'Gate not run: pages are still open in the folder.',
          '',
          `It runs once, at close, in the folder: \`${check.command}\` tests the folder and its running stack, not the pushed commit alone.`,
        ];
      case 'scratch': {
        const where = `in a scratch worktree of the pushed commit ${check.sha.slice(0, 7)}`;
        if (check.state === 'running') return [`Gate running ${where}: \`${check.command}\`.`];
        if (check.state === 'not_run')
          return [`Gate not run ${where}: it was stopped before it finished. \`${check.command}\``];
        if (check.state === 'unknown')
          return [
            `Gate result unknown ${where}: no gate of it has finished since 10db last started. \`${check.command}\``,
          ];
        return check.state === 'passed'
          ? [`Gate passed ${where}: \`${check.command}\`.`]
          : [`Gate failed ${where}: \`${check.command}\`. The pass's header in 10db says so.`];
      }
      case 'folder':
        return [
          `Gate ${check.passed ? 'passed' : 'failed'} in the folder at close: \`${check.command}\` tested the folder and its running stack, not the pushed commit alone.`,
          ...(check.dirty.length > 0
            ? [
                '',
                'Files that differed from the pushed commit when it ran (left out of the pass):',
                '',
                ...check.dirty.map((path) => `- ${path}`),
              ]
            : []),
        ];
    }
  })();
  return [...lines, '', ciLine].join('\n');
}
