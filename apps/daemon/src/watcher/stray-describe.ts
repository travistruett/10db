import { foldCase, GitDirPart, gitDirPart } from './git-dir-part';
import { isEnvSecretName } from './strays';

/** What a stray-write card tells the builder about a file, in plain words. */
export interface StrayDescription {
  /** What the file is for. */
  readonly purpose: string;
  /** What probably wrote it. */
  readonly writer: string;
  /** What a bad change to it could do. */
  readonly risk: string;
  /**
   * Whether Dismiss is the answer to recommend. False where both answers leave the file in place and the real
   * remedy is to undo the change.
   */
  readonly recommendDismiss: boolean;
}

interface StrayRow {
  matches(rel: string): boolean;
  readonly description: StrayDescription;
}

/** The file's name, case folded as the sensitive checks fold it. */
const basename = (rel: string): string => foldCase(rel.slice(rel.lastIndexOf('/') + 1));

/** What a path no row names is: any file in the project. */
const FALLBACK: StrayDescription = {
  purpose: 'A file in this project.',
  writer: 'A task, or a tool you ran.',
  risk: 'No task was holding the part of the project it belongs to, so nothing was watching it.',
  recommendDismiss: true,
};

/** First match wins. */
const ROWS: readonly StrayRow[] = [
  {
    matches: (rel) => gitDirPart(rel) === GitDirPart.Config,
    description: {
      purpose: "Git's settings for this project.",
      writer: 'Git itself (a branch or remote set up), a setup tool, or a task.',
      risk: 'A setting can make git run a program of its choosing, or send your code somewhere else.',
      recommendDismiss: false,
    },
  },
  {
    matches: (rel) => gitDirPart(rel) === GitDirPart.Hooks,
    description: {
      purpose: 'A program git runs when you commit, push or merge.',
      writer: 'A hook installer such as lefthook or husky, or a task.',
      risk: 'It runs on your machine with your access every time git reaches that step.',
      recommendDismiss: true,
    },
  },
  {
    matches: (rel) => gitDirPart(rel) === GitDirPart.Info,
    description: {
      purpose: "Git's own local rules for this project, such as files it should ignore.",
      writer: 'Git or a setup tool, or a task.',
      risk: 'A rule here can hide later changes from git, so they would go unnoticed.',
      recommendDismiss: false,
    },
  },
  {
    matches: (rel) => isEnvSecretName(basename(rel)),
    description: {
      purpose: 'Secrets and settings your app reads, such as keys and passwords.',
      writer: 'A task setting the app up, or a tool you ran.',
      risk: 'Keys written or changed here can be read by anything that runs in the project.',
      recommendDismiss: true,
    },
  },
  {
    matches: (rel) => /^(agents|claude)\.md$/.test(basename(rel)),
    description: {
      purpose: 'Instructions every agent working in this project follows.',
      writer: 'A task that changed the rules it works by, or you.',
      risk: 'A change here changes how every later task behaves.',
      recommendDismiss: true,
    },
  },
  {
    matches: (rel) => /^\.?lefthook(-local)?\.ya?ml$/.test(basename(rel)),
    description: {
      purpose: "The checks that run before each commit and push (lefthook's settings).",
      writer: 'A task or you.',
      risk: 'It can loosen or replace the checks, or run another program at commit time.',
      recommendDismiss: true,
    },
  },
];

/** What the card says about `rel`. */
export function describeStray(rel: string): StrayDescription {
  return ROWS.find((candidate) => candidate.matches(rel))?.description ?? FALLBACK;
}

/**
 * The block of a stray card's body that explains the file, ending the card's own lines. `writtenAt` is the
 * file's last write, or null when it cannot be read.
 */
export function strayExplanation(
  rel: string,
  writtenAt: Date | null,
  trustOffered: boolean,
  keepsChanging: boolean,
): string {
  const what = describeStray(rel);
  const when =
    writtenAt === null
      ? ''
      : ` Last written at ${writtenAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.`;
  return [
    `What it is: ${what.purpose}`,
    `Probably written by: ${what.writer}${when}`,
    `The risk: ${what.risk}`,
    keepsChanging
      ? 'It keeps changing, so trusting one version would not help. If you did not expect this, undo it in the project.'
      : trustOffered
        ? 'If you did not expect this, undo it in the project. Trust This Version stops flagging this exact content.'
        : 'If you did not expect this, undo it in the project.',
  ].join('\n');
}
