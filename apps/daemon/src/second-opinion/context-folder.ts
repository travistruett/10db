import { cpSync, existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  ConversationItemKind,
  parseItemBody,
  SecondOpinionInclude,
  SecondOpinionLens,
  type SecondOpinionBody,
} from '@10db/contracts';
import {
  getProject,
  listItems,
  listShapeAttachments,
  planOfChat,
  type ChatRow,
  type DbReader,
} from '@10db/db';
import { chatRoot } from '../chat';
import { exportLayout, readRecordForExport } from '../plan-record';

// What a reviewer reads: a folder of its own holding exactly what the builder ticked, and nothing else.

/** A path's own files in a unified diff, split from the rest of it. */
const DIFF_HEADER = /^diff --git a\/(.+?) b\/(.+)$/;

/**
 * The diff without the files that must never leave: each file's block is kept or cut by `excluded`, and the
 * cut ones are named so the card can say so. Pure.
 */
export function cleanDiff(
  diff: string,
  excluded: (path: string) => boolean,
): { readonly diff: string; readonly left: readonly string[] } {
  const blocks = diff.split(/^(?=diff --git )/m);
  const kept: string[] = [];
  const left: string[] = [];
  for (const block of blocks) {
    const head = DIFF_HEADER.exec(block.split('\n')[0] ?? '');
    const path = head?.[2];
    if (path !== undefined && excluded(path)) left.push(path);
    else kept.push(block);
  }
  return { diff: kept.join(''), left };
}

export interface ContextDeps {
  readonly db: DbReader;
  /** Where the plans' folders are: `<shapesDir>/<plan>/files` holds a plan's dropped files. */
  readonly shapesDir: string;
  /** The checkout's secret files by real path. */
  readonly secretFiles: (root: string) => Promise<readonly string[]>;
  /** Paths no session reads (10db's data, account configs). */
  readonly protectedReads: readonly string[];
  /** What the chat changed, as a unified diff; rejects when it has changed nothing. */
  readonly diffOf: (chat: ChatRow) => Promise<string>;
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

const has = (opinion: SecondOpinionBody, item: SecondOpinionInclude): boolean =>
  opinion.include.includes(item);

/** Writes the folder from the ticked items; answers what it left out and why. */
export async function writeContext(
  deps: ContextDeps,
  opinion: SecondOpinionBody,
  chat: ChatRow,
  dir: string,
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
      const secrets = new Set(await deps.secretFiles(root));
      const cut = cleanDiff(await deps.diffOf(chat), (path) => {
        const full = resolve(root, path);
        return (
          secrets.has(full) ||
          [...secrets].some((s) => s.endsWith(`/${path}`)) ||
          deps.protectedReads.some((p) => full === p || full.startsWith(`${p}/`))
        );
      });
      await put('diff.patch', cut.diff);
      if (cut.left.length > 0)
        omitted.push(
          `${String(cut.left.length)} secret or protected ${cut.left.length === 1 ? 'file' : 'files'} in the diff`,
        );
    } catch {
      omitted.push('the diff: this session has no changes to read yet');
    }
  }
  if (has(opinion, SecondOpinionInclude.Conversation)) {
    const lines = listItems(deps.db, chat.conversationId).flatMap((item) => {
      switch (item.kind) {
        case ConversationItemKind.Message:
          return [`## Builder\n\n${parseItemBody(item.kind, item.body).text}`];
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
