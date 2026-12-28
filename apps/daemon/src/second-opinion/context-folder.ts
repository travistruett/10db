import { cpSync, existsSync, rmSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import {
  ConflictError,
  ConversationItemKind,
  isFromAgent,
  parseItemBody,
  SecondOpinionInclude,
  SecondOpinionLens,
  SecondOpinionState,
  type SecondOpinionBody,
  type SecondOpinionId,
} from '@10db/contracts';
import {
  getProject,
  listFiles,
  listItems,
  listShapeAttachments,
  planOfChat,
  type ChatRow,
  type DbReader,
} from '@10db/db';
import { chatRoot } from '../chat';
import { isSecretFileName } from '../guard';
import type { Logger } from '../log';
import { exportLayout, readRecordForExport } from '../plan-record';
import { chatOfOpinion, readOpinion } from './store';

// What a reviewer reads: a folder of its own holding exactly what the builder ticked, and nothing else.

/** Names that hold keys whatever the folder: a private key, a certificate bundle, a keystore. */
const KEY_NAME =
  /(?:^|\/)(?:id_(?:rsa|dsa|ecdsa|ed25519)[^/]*|[^/]*\.(?:pem|key|p12|pfx|jks|keystore|asc|gpg))$/i;
/** Folders whose whole contents are credentials. */
const KEY_FOLDER = /(?:^|\/)\.(?:ssh|aws|gnupg)(?:\/|$)/;

/**
 * The paths among `paths` that must never reach a reviewer: by name (a `.env*` file that is no template, a key
 * file, a credentials folder), by being one of the checkout's secret files or under a protected path. The name
 * is read from the path text, so a file the change deleted or renamed away is cut as one still on disk is.
 * An empty path, or one with a NUL, can't be judged and is cut too. Pure.
 */
export function secretPathsIn(
  paths: readonly string[],
  root: string,
  secretFiles: readonly string[],
  protectedReads: readonly string[],
): string[] {
  return paths.filter((path) => {
    if (path === '' || path.includes('\0')) return true;
    const full = resolve(root, path);
    return (
      isSecretFileName(basename(path)) ||
      KEY_NAME.test(path) ||
      KEY_FOLDER.test(path) ||
      secretFiles.some((s) => full === s || full.startsWith(`${s}/`) || s.endsWith(`/${path}`)) ||
      protectedReads.some((p) => full === p || full.startsWith(`${p}/`))
    );
  });
}

export interface ContextDeps {
  readonly db: DbReader;
  /** Where the plans' folders are: `<shapesDir>/<plan>/files` holds a plan's dropped files. */
  readonly shapesDir: string;
  /** The checkout's secret files by real path. */
  readonly secretFiles: (root: string) => Promise<readonly string[]>;
  /** Paths no session reads (10db's data, account configs). */
  readonly protectedReads: readonly string[];
  /**
   * What the chat changed, with the diff text of the `only` paths (every file when undefined); the file list always covers every file, a
   * rename as the old path and the new one. Rejects when it has changed nothing.
   */
  readonly changesOf: (
    chat: ChatRow,
    only: readonly string[] | undefined,
  ) => Promise<{
    readonly diff: string;
    readonly truncated: boolean;
    readonly files: readonly {
      readonly path: string;
      readonly added: number | null;
      readonly removed: number | null;
    }[];
  }>;
}

/** How git writes a path in a diff header: quoted, with octal escapes, when it holds a control or non-ASCII byte, a quote or a backslash. */
function headerPath(path: string): string {
  if (!/[^\x20-\x7e]|["\\]/.test(path)) return path;
  const escaped = [...Buffer.from(path, 'utf8')]
    .map((byte) => {
      if (byte === 0x22) return '\\"';
      if (byte === 0x5c) return '\\\\';
      if (byte >= 0x20 && byte < 0x7f) return String.fromCharCode(byte);
      return `\\${byte.toString(8).padStart(3, '0')}`;
    })
    .join('');
  return `"${escaped}"`;
}

/**
 * The blocks of `diff` whose header names exactly one of the judged `allowed` paths (a diff without renames
 * names a file once on each side); any other block, or text before the first block, is dropped and counted.
 * Pure.
 */
export function keepJudgedBlocks(
  diff: string,
  allowed: readonly string[],
): { readonly diff: string; readonly dropped: number } {
  const headers = new Set(
    allowed.flatMap((path) => [`diff --git ${headerPath(`a/${path}`)} ${headerPath(`b/${path}`)}`]),
  );
  let dropped = 0;
  const kept = diff.split(/^(?=diff --git )/m).filter((block) => {
    if (block === '') return false;
    if (headers.has(block.split('\n')[0] ?? '')) return true;
    dropped += 1;
    return false;
  });
  return { diff: kept.join(''), dropped };
}

/** The folder a reviewer reads in: the checkout when Repository is ticked (the chat's worktree if it has one). */
export function repositoryRootOf(
  db: DbReader,
  chat: ChatRow,
  opinion: Pick<SecondOpinionBody, 'include'>,
  dir: string,
): string {
  if (!opinion.include.includes(SecondOpinionInclude.Repository)) return dir;
  return chatRoot(chat, getProject(db, chat.projectId)).root;
}

/**
 * Deletes the folder at `dir` when its chat is archived and the opinion is not Running: what the archive had to
 * leave for a reviewer that was reading it. Synchronous, so no new ask can start writing the folder midway.
 */
export function dropContextIfOver(db: DbReader, id: SecondOpinionId, dir: string): void {
  const { body, conversationId } = readOpinion(db, id);
  if (body.state === SecondOpinionState.Running) return;
  if (chatOfOpinion(db, conversationId).archivedAt === null) return;
  // oxlint-disable-next-line 10db/no-sync-tree-removal -- only 10db fills this tree: the brief and the ticked items
  rmSync(dir, { recursive: true, force: true });
}

const has = (opinion: SecondOpinionBody, item: SecondOpinionInclude): boolean =>
  opinion.include.includes(item);

/** Writes the folder from the ticked items; answers what it left out and why. */
export async function writeContext(
  deps: ContextDeps,
  opinion: SecondOpinionBody,
  chat: ChatRow,
  dir: string,
  log: Pick<Logger, 'warn'>,
): Promise<string[]> {
  const omitted: string[] = [];
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const put = async (name: string, text: string): Promise<void> => {
    const path = join(dir, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text, { mode: 0o600 });
  };
  await put(
    'brief.md',
    [
      `# Second opinion: ${opinion.lens}`,
      opinion.lens === SecondOpinionLens.Question && opinion.question !== null
        ? `\n## Question\n\n${opinion.question}`
        : '',
      `\n## Brief\n\n${opinion.brief}\n`,
    ].join('\n'),
  );

  const plan = planOfChat(deps.db, chat.id);
  if (has(opinion, SecondOpinionInclude.Plan)) {
    if (plan === null) omitted.push('the plan: this session has none');
    else
      for (const file of exportLayout(readRecordForExport(deps.db, plan)))
        await put(join('plan', file.path), file.text);
  }
  if (plan === null)
    for (const [item, what] of [
      [SecondOpinionInclude.Mockups, 'the mock-ups'],
      [SecondOpinionInclude.Files, 'the files'],
    ] as const)
      if (has(opinion, item)) omitted.push(`${what}: this session has no plan`);
  if (has(opinion, SecondOpinionInclude.Mockups) && plan !== null)
    for (const row of listShapeAttachments(deps.db, plan).filter((a) => a.kind === 'mockup'))
      await put(join('mockups', `${row.key}.html`), row.body);
  if (has(opinion, SecondOpinionInclude.Files) && plan !== null) {
    // The plan's dropped files with their extractions beside them (`text/<name>.txt`), so no harness needs a reader.
    const source = join(deps.shapesDir, plan, 'files');
    if (existsSync(source)) cpSync(source, join(dir, 'files'), { recursive: true });
  }
  if (has(opinion, SecondOpinionInclude.Diff)) {
    try {
      const root = chatRoot(chat, getProject(deps.db, chat.projectId)).root;
      const files = (await deps.changesOf(chat, undefined)).files;
      const all = files.map((f) => f.path);
      const byName = secretPathsIn(all, root, await deps.secretFiles(root), deps.protectedReads);
      // Git shows a renamed secret as a deletion and an addition under a name that says nothing; with a secret
      // deleted in this change, every file that only adds lines could be its content, so none is sent.
      const deletedSecret = files.some(
        (f) => byName.includes(f.path) && f.added === 0 && (f.removed ?? 0) > 0,
      );
      const cut = deletedSecret
        ? files.filter((f) => byName.includes(f.path) || (f.removed ?? 0) === 0).map((f) => f.path)
        : byName;
      const allowed = all.filter((path) => !cut.includes(path));
      // Only the judged paths are asked for, and only their blocks are kept: the folder is live, so a file that
      // appeared since the list was read, or one a path matched beneath it, is never sent unjudged.
      const changes = await deps.changesOf(chat, allowed);
      const kept = keepJudgedBlocks(changes.diff, allowed);
      // The reviewer reads only this folder, so the patch itself says it is cut.
      await put(
        'diff.patch',
        changes.truncated
          ? `${kept.diff}\n[10db cut this patch at 512 KiB: later changes, whole files among them, are missing.]\n`
          : kept.diff,
      );
      if (changes.truncated) omitted.push('part of the diff: it is over 512 KiB');
      const left = cut.length + kept.dropped;
      if (left > 0)
        omitted.push(
          `${String(left)} secret, protected or unchecked ${left === 1 ? 'file' : 'files'} in the diff`,
        );
    } catch (error) {
      log.warn({ err: error }, "a second opinion was given no diff of the session's changes");
      // A refusal's first clause is the builder's to read; what follows it, or any other error, is git's.
      const why = error instanceof ConflictError ? error.message.split(/[:\n]/)[0] : null;
      omitted.push(`the diff: ${why ?? 'it could not be read'}`);
    }
  }
  if (has(opinion, SecondOpinionInclude.Conversation)) {
    const kept = new Map(listFiles(deps.db, chat.conversationId).map((file) => [file.id, file]));
    const lines = listItems(deps.db, chat.conversationId).flatMap((item) => {
      switch (item.kind) {
        case ConversationItemKind.Message: {
          const body = parseItemBody(item.kind, item.body);
          const files = (body.attached ?? []).flatMap((id) => {
            const file = kept.get(id);
            return file === undefined ? [] : [`[file] ${file.storedPath} (${file.name})`];
          });
          return [
            `## ${isFromAgent(body.text) ? 'An agent' : 'Builder'}\n\n${[body.text, ...files].join('\n')}`,
          ];
        }
        case ConversationItemKind.AgentMessage:
          return [`## Agent\n\n${parseItemBody(item.kind, item.body).text}`];
        case ConversationItemKind.ToolCall:
          return [`> tool: ${parseItemBody(item.kind, item.body).title}`];
        case ConversationItemKind.Reasoning:
        case ConversationItemKind.Notice:
        case ConversationItemKind.Digest:
        case ConversationItemKind.Card:
        case ConversationItemKind.Plan:
        case ConversationItemKind.ShapeEvent:
        case ConversationItemKind.TurnMarker:
        case ConversationItemKind.SecondOpinion:
          return [];
      }
    });
    await put('conversation.md', `${lines.join('\n\n')}\n`);
  }
  return omitted;
}
