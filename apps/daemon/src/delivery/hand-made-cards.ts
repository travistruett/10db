import { basename } from 'node:path';
import { BuilderOwns, CardDecider, DecisionRule, Urgency, type ProjectId } from '@10db/contracts';
import { BY_ANSWER, blockDetail, CardTier, decidedByBuilder } from '../inbox';
import {
  askBrief,
  detailOf,
  listPaths,
  worktreeOffer,
  type Card,
  type DeliveryNotice,
} from './cards';

/** A worktree in the hand-made folder whose pull request merged and which holds nothing unsaved. */
export interface MergedHandMade {
  readonly path: string;
  readonly branch: string;
}

/**
 * The fold keys of the hand-made folder's cards. A project has one merged card, which each look
 * brings in line with the worktrees that have merged then: the key is the same whatever it lists,
 * and a Keep answer holds for the paths its card listed (`keptPaths`).
 */
export const MERGED_KEY_PREFIX = 'hand-made-merged:';

export const handMadeKey = {
  merged: `${MERGED_KEY_PREFIX}offer`,
  spotlight: (folder: string): string => `hand-made-spotlight-note:${folder}`,
  /** The key of the card that once offered to write a marker file; any open one is withdrawn. */
  spotlightMarker: (folder: string): string => `hand-made-spotlight:${folder}`,
} as const;

/** What the answers did, for the builder to read in Activity: they offer nothing to answer. */
export const handMadeNotices = {
  removed: (folder: string, removed: readonly string[]): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    tone: 'info',
    line: `Removed ${String(removed.length)} merged working folder${removed.length === 1 ? '' : 's'} from ${folder}`,
    body:
      removed.length === 0
        ? 'Nothing was removed: each folder changed since the offer (a new change, a lock, or a pull request no longer merged).'
        : `Removed:\n${listPaths(removed)}\n\nThe branches are still in your repository. Any folder that changed since the offer was left.`,
    key: `hand-made-removed:${folder}`,
  }),
  /**
   * One worktree removed by the rule: merged, clean, idle and unused. Undo makes it again from its
   * branch and copies back what was saved (`keptDir`, null when nothing was).
   */
  removedByRule: (input: {
    readonly projectId: ProjectId;
    readonly path: string;
    readonly branch: string;
    readonly keptDir: string | null;
  }): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    tone: 'info',
    line: `Removed the merged working folder ${basename(input.path)}; its branch is kept`,
    body: [
      `Folder: ${input.path}`,
      `Branch: ${input.branch}`,
      'Its pull request merged, it had no uncommitted change, nothing in it was touched for a day and no process was running in it, so 10db removed it. The branch is still in your repository.',
      ...(input.keptDir === null ? [] : [`Files only it held are saved in ${input.keptDir}.`]),
      'Undo makes the folder again from its branch.',
    ].join('\n\n'),
    key: `hand-made-removed:${input.path}`,
    decision: {
      by: CardDecider.Rule,
      rule: DecisionRule.MergedWorktree,
      confidence: null,
      undo: {
        state: 'undoable',
        action: {
          kind: 'restore_worktree',
          projectId: input.projectId,
          path: input.path,
          branch: input.branch,
          keptDir: input.keptDir,
        },
      },
    },
  }),
  /** A removal the builder asked for failed part-way; the offer is not made again. */
  removeFailed: (error: unknown): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    tone: 'warning',
    line: "Merged working folders weren't all removed",
    body: `${detailOf(error)}\n\nWhat was removed before the failure is gone. 10db does not offer the same folders again; remove the rest yourself with git worktree remove.`,
    key: 'hand-made-remove-failed',
  }),
} as const;

/** The worktree lines of a merged card's body, for a card raised before it carried `detail.paths`. */
const LISTED_WORKTREE = /^- (.+) \([^()]*\)$/;

/**
 * The paths a merged card names, or null when they can't all be told: its detail's list, else the
 * body's lines, which stop at a cut ("and N more") that hides the rest.
 */
export function mergedCardPaths(card: {
  readonly body: string;
  readonly detail: Record<string, unknown> | null;
}): string[] | null {
  const stored = card.detail?.['paths'];
  if (Array.isArray(stored) && stored.every((p): p is string => typeof p === 'string'))
    return stored;
  const lines = card.body.split('\n');
  if (lines.some((line) => /^- and \d+ more$/.test(line))) return null;
  const paths = lines.flatMap((line) => LISTED_WORKTREE.exec(line)?.[1] ?? []);
  return paths.length === 0 ? null : paths;
}

export const handMadeCards = {
  merged: (folder: string, worktrees: readonly MergedHandMade[]): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.OneWayDoor),
    brief: askBrief(
      `${String(worktrees.length)} working ${worktrees.length === 1 ? 'folder' : 'folders'} you made ${worktrees.length === 1 ? 'has' : 'have'} a merged pull request and nothing left to keep.`,
      "They are your folders, and removing one can't be undone, so 10db asks first.",
      'The folders stay, and so does the load their node_modules and build output add to your editor and Spotlight.',
    ),
    title: `Remove ${String(worktrees.length)} merged working ${worktrees.length === 1 ? 'folder' : 'folders'} of yours?`,
    body: `Each pull request below merged, the branch holds nothing the pull request lacks, and the folder has no uncommitted changes or loose files. Every one keeps a copy of node_modules and build output that the editor, Spotlight and the file watcher keep reading, which adds to the load. They are in ${folder}.\n\n${listPaths(worktrees.map((w) => `${w.path} (${w.branch})`))}\n\nRemoving them keeps the branches.`,
    foldKey: handMadeKey.merged,
    refresh: true,
    ...worktreeOffer(
      { kind: 'merged-hand-made' },
      {
        paths: worktrees.map((w) => w.path),
        // Removing deletes each folder, so every one is read whole above the answers.
        ...blockDetail(worktrees.map((w) => ({ text: w.path, note: w.branch }))),
      },
    ),
  }),
  spotlight: (folder: string): Card => ({
    tier: CardTier.Ask,
    urgency: Urgency.Low,
    closesWhen: {
      by: 'withdrawn',
      when: 'the folder holds no worktree or the answer is given (hand-made-worktrees)',
    },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    brief: askBrief(
      'Spotlight indexes every file in the folder that holds your extra working folders, which keeps your Mac busy.',
      'The folder is yours, so 10db changes nothing in it. Only Keep is offered, and it only stops this card coming back.',
      'Stays here, and 10db keeps noting it.',
    ),
    title: 'Spotlight indexes your extra working folders',
    body: `${folder} holds your hand-made working folders (git worktrees), each with its own node_modules and build output. Spotlight (mds_stores and mdworker) indexes every file there, and installs and test runs keep it busy.\n\nSpotlight skips any folder whose name ends in .noindex. Make new ones in ${folder.replace(/-worktrees$/, '-worktrees.noindex')}, beside the project's folder; the ones here leave as their work merges. 10db changes nothing here.`,
    foldKey: handMadeKey.spotlight(folder),
    ...worktreeOffer({ kind: 'spotlight', path: folder }),
  }),
};
