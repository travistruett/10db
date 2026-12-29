import {
  counted,
  type LimitName,
  type SubagentRunStatus,
  type ToolCallView,
} from '@10db/contracts';
import type { ToolEntry } from './entry';
import { ownToolRow } from './own-tool-row';

// The words of a tool row (sessions UI spec §7.3 and §14), one pure table per kind. A row draws
// `verb`, `target` in mono and `meta` dimmed; `name` is the whole row as a
// screen reader says it.

/** The Tabler icon a row draws, by name. */
export const ToolIcon = {
  Terminal: 'terminal',
  Pencil: 'pencil',
  File: 'file',
  Search: 'search',
  Plug: 'plug',
  Hierarchy: 'hierarchy',
  World: 'world',
  Tool: 'tool',
  Brain: 'brain',
} as const;
export type ToolIcon = (typeof ToolIcon)[keyof typeof ToolIcon];

export interface ToolRowWords {
  readonly icon: ToolIcon;
  readonly verb: string;
  readonly target: string | null;
  readonly meta: string | null;
  readonly name: string;
}

/** What each limit would do, as "Held back: this would …" ends. */
const LIMIT_WORDS: Readonly<Record<LimitName, string>> = {
  destroys_data: "destroy data it didn't create",
  sends_data_out: 'send data out',
  reads_secrets: 'read secrets',
  writes_live: 'write to something live',
};

/** "9 s" under a minute, then whole minutes; null for no duration. */
export function formatDuration(ms: number | null): string | null {
  if (ms === null) return null;
  if (ms < 60_000) return `${String(Math.round(ms / 1000))} s`;
  return `${String(Math.max(1, Math.round(ms / 60_000)))} min`;
}

/** A duration as a screen reader says it: "9 seconds", "1 minute". */
function spokenDuration(ms: number | null): string | null {
  if (ms === null) return null;
  if (ms < 60_000) {
    const s = Math.round(ms / 1000);
    return `${String(s)} ${s === 1 ? 'second' : 'seconds'}`;
  }
  const m = Math.max(1, Math.round(ms / 60_000));
  return `${String(m)} ${m === 1 ? 'minute' : 'minutes'}`;
}

/** The host a fetched address names, or the address as given when it doesn't parse. */
function hostOf(url: string): string {
  return URL.parse(url)?.host ?? url;
}

/** The text as a web page's address, or null when it is not one. */
export function webPage(text: string): string | null {
  const url = URL.parse(text.trim());
  return url !== null && (url.protocol === 'https:' || url.protocol === 'http:') ? url.href : null;
}

/**
 * An `other` call's title read as Plan's tool lines are written: the part before the first ` · `
 * is the tool's name, and the rest its target. A title with no ` · ` is all name.
 */
function otherParts(title: string, preview: string): { name: string; target: string | null } {
  const at = title.indexOf(' · ');
  if (at === -1)
    return { name: title === '' ? preview : title, target: preview === '' ? null : preview };
  return { name: title.slice(0, at), target: title.slice(at + 3) };
}

/**
 * An MCP call's arguments as a row shows them, those the row's own sentence says left out; null for a call that
 * sends nothing more.
 */
export function argumentsOf(call: Extract<ToolCallView, { kind: 'mcp' }>): string | null {
  const own = ownToolRow(call);
  if (own !== null) return own.rest;
  return ['', '{}', 'null'].includes(call.argumentsPreview) ? null : call.argumentsPreview;
}

const RUN_WORDS: Readonly<Record<SubagentRunStatus, string>> = {
  running: 'running',
  completed: 'finished',
  failed: 'failed',
  stopped: 'stopped',
};

/** Codex says it started a subagent and nothing after: not its steps, not its end, and no stop of one. */
export const startsOnly = (call: ToolCallView): boolean => call.harnessTool === 'spawnAgent';

/** The verb, target and meta a call's kind gives, before its status adds to them. */
interface KindWords {
  readonly icon: ToolIcon;
  readonly verb: string;
  readonly target: string | null;
  readonly meta: string | null;
  /** The meta as spoken, when it differs. */
  readonly spoken?: string | null;
  /** What joins the verb and the target in the spoken name. */
  readonly join: ' ' | ': ';
  /** What joins the meta to the rest of the spoken name, when not a comma. */
  readonly metaJoin?: ' ';
}

function kindWords(call: ToolCallView, nested: number): KindWords {
  // A call still running is said in the present tense.
  const now = call.status === 'running';
  switch (call.kind) {
    case 'command': {
      const exit =
        call.status === 'failed' && call.exitCode !== null ? `exit ${String(call.exitCode)}` : null;
      const time = formatDuration(call.durationMs);
      const spokenTime = spokenDuration(call.durationMs);
      return {
        icon: ToolIcon.Terminal,
        // The agent's own words for it beat a line of shell; the command is what the row opens to. A denied
        // command is always shown itself: the builder may allow it from this row, and the words are the agent's.
        ...(call.description === null || call.status === 'denied'
          ? { verb: now ? 'Running' : 'Ran', target: call.command }
          : { verb: call.description, target: null }),
        meta: [exit, time].filter((p) => p !== null).join(' · ') || null,
        spoken: [exit, spokenTime].filter((p) => p !== null).join(', ') || null,
        join: ' ',
      };
    }
    case 'edit': {
      // A call still running with no hunks is shown before its input has streamed: no counts yet.
      const counts =
        call.status === 'running' && call.hunks.length === 0
          ? null
          : `+${String(call.addedLines)} −${String(call.removedLines)}`;
      switch (call.change) {
        case 'add':
          return {
            icon: ToolIcon.Pencil,
            verb: now ? 'Creating' : 'Created',
            target: call.path,
            meta: counts,
            join: ' ',
          };
        case 'delete':
          return {
            icon: ToolIcon.Pencil,
            verb: now ? 'Deleting' : 'Deleted',
            target: call.path,
            meta: counts,
            join: ' ',
          };
        case 'move':
          return {
            icon: ToolIcon.Pencil,
            verb: now ? 'Moving' : 'Moved',
            target: call.path,
            meta: call.movePath === null ? null : `to ${call.movePath}`,
            join: ' ',
            metaJoin: ' ',
          };
        case 'update':
          return {
            icon: ToolIcon.Pencil,
            verb: now ? 'Editing' : 'Edited',
            target: call.path,
            meta: counts,
            join: ' ',
          };
      }
      break;
    }
    case 'read':
      return {
        icon: ToolIcon.File,
        verb: now ? 'Reading' : 'Read',
        target: call.path,
        meta: null,
        join: ' ',
      };
    case 'search':
      return {
        icon: ToolIcon.Search,
        verb: now ? 'Searching for' : 'Searched for',
        target: call.pattern,
        meta: call.matchCount === null ? null : counted(call.matchCount, 'match', 'matches'),
        join: ' ',
      };
    case 'mcp': {
      const own = ownToolRow(call);
      return {
        icon: ToolIcon.Plug,
        verb: own === null ? `${call.server} · ${call.tool}` : own.sentence,
        target: own === null ? argumentsOf(call) : null,
        meta: null,
        join: ': ',
      };
    }
    case 'subagent': {
      // Where the agent reports only that it started one, the call's end is the start's, not the work's.
      const started = now ? 'starting' : call.status === 'done' ? 'started' : null;
      const run = call.run;
      const parts = startsOnly(call)
        ? [started, call.model]
        : [
            run === null ? null : RUN_WORDS[run.status],
            counted(nested, 'call', 'calls'),
            formatDuration(run === null ? call.durationMs : run.durationMs),
            call.model,
          ];
      return {
        icon: ToolIcon.Hierarchy,
        verb: 'Subagent:',
        target: call.description ?? call.promptPreview,
        meta: parts.filter((p) => p !== null).join(' · ') || null,
        join: ' ',
      };
    }
    case 'web': {
      // Codex reports a page it opened as a search whose query is the page's address.
      const page = call.query === null ? call.url : webPage(call.query);
      if (page !== null)
        return {
          icon: ToolIcon.World,
          verb: now ? 'Fetching' : 'Fetched',
          target: hostOf(page),
          meta: null,
          join: ' ',
        };
      const query = call.query ?? '';
      return query === ''
        ? {
            icon: ToolIcon.World,
            verb: now ? 'Searching the web' : 'Searched the web',
            target: null,
            meta: null,
            join: ' ',
          }
        : {
            icon: ToolIcon.World,
            verb: now ? 'Searching the web for' : 'Searched the web for',
            target: `‘${query}’`,
            meta: null,
            join: ' ',
          };
    }
    case 'other': {
      const { name, target } = otherParts(call.title, call.inputPreview);
      return { icon: ToolIcon.Tool, verb: `Used ${name}`, target, meta: null, join: ': ' };
    }
  }
}

/** What a denied call's row says, by who denied it. */
function deniedMeta(call: ToolCallView): string | null {
  switch (call.deniedBy) {
    case '10db':
      return call.refusal === null || call.refusal === ''
        ? '10db stopped this'
        : `10db stopped this: ${call.refusal}`;
    case 'builder':
      return 'You denied this';
    case 'judge':
      return call.limit === null
        ? 'Held back at a limit'
        : `Held back: this would ${LIMIT_WORDS[call.limit]}`;
    case null:
      return null;
  }
}

/** The words of one call's row. `nested` counts a subagent's calls. */
export function toolRowWords(call: ToolCallView, nested = 0): ToolRowWords {
  const kind = kindWords(call, nested);
  const said = kind.target === null ? kind.verb : `${kind.verb}${kind.join}${kind.target}`;
  if (call.status === 'denied') {
    const meta = deniedMeta(call);
    // 10db's own reason is already in its meta; another denier's reason follows it.
    const reason = call.deniedBy === '10db' ? null : call.refusal;
    const why = [meta ?? 'denied', reason].filter((p) => p !== null && p !== '');
    return { ...kind, meta, name: [said, ...why].join(', ') };
  }
  // A subagent with a run of its own already says how it stands.
  const failed =
    (call.status === 'failed' && !(call.kind === 'subagent' && call.run !== null)) ||
    (call.kind === 'mcp' && call.error !== null);
  const spoken = kind.spoken === undefined ? kind.meta : kind.spoken;
  const status = failed ? `${said}, failed` : said;
  // A call the agent tried that did not work is routine (a file that is not there): a quiet word on a dimmed
  // row, never red, which is for what the builder must act on. A command's exit code already says it.
  const meta =
    !failed || (call.kind === 'command' && kind.meta !== null)
      ? kind.meta
      : kind.meta === null
        ? 'failed'
        : `failed · ${kind.meta}`;
  return {
    icon: kind.icon,
    verb: kind.verb,
    target: kind.target,
    meta,
    name: spoken === null ? status : `${status}${kind.metaJoin ?? ', '}${spoken}`,
  };
}

/** A folded run of reads and searches: "Read 5 files, searched 2 times", or what it reads now. */
export function groupWords(entries: readonly ToolEntry[]): { text: string; name: string } {
  const last = entries.at(-1)?.call;
  if (last?.status === 'running') {
    const text =
      last.kind === 'read'
        ? `Reading ${last.path}`
        : last.kind === 'search'
          ? `Searching for ${last.pattern}`
          : 'Reading';
    return { text, name: text };
  }
  const reads = entries.filter((e) => e.call.kind === 'read').length;
  const searches = entries.filter((e) => e.call.kind === 'search').length;
  const read = reads === 0 ? null : `Read ${counted(reads, 'file', 'files')}`;
  const searched =
    searches === 0
      ? null
      : `${read === null ? 'Searched' : 'searched'} ${counted(searches, 'time', 'times')}`;
  const text = [read, searched].filter((p) => p !== null).join(', ');
  return { text, name: text };
}

/** A folded run of edits: "Edited 5 files · +40 −12". */
export function editGroupWords(entries: readonly ToolEntry[]): { text: string; name: string } {
  let added = 0;
  let removed = 0;
  for (const { call } of entries)
    if (call.kind === 'edit') {
      added += call.addedLines;
      removed += call.removedLines;
    }
  const paths = new Set(entries.flatMap(({ call }) => (call.kind === 'edit' ? [call.path] : [])));
  const files = `Edited ${counted(paths.size, 'file', 'files')}`;
  const counts = `+${String(added)} −${String(removed)}`;
  return { text: `${files} · ${counts}`, name: `${files}, ${counts}` };
}
