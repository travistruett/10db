import type { PassViewDto } from '@10db/contracts';
import { prName } from './pr-button';
import { PrPhase, type PrState } from './pass-pr-state';

/** The pass card's one sentence: what the builder does next, with the pull request as a link once it exists. */
export interface PassLine {
  readonly text: string;
  /** The pull request, drawn as a link at the sentence's start. */
  readonly link: { readonly url: string; readonly label: string } | null;
  /** A failure the sentence names, drawn red. */
  readonly failed: boolean;
}

export interface PassLineFacts {
  readonly total: number;
  readonly committed: number;
  readonly pr: PrState;
  readonly checks: PassViewDto['checks']['gate']['state'];
  /** The branch the pass lands on at its close when it has no pull request; else null. */
  readonly mergeTo: string | null;
}

const plain = (text: string): PassLine => ({ text, link: null, failed: false });

/** Whether a pass of `total` pages has them all committed, with at least one page. */
export function allCommitted(total: number, committed: number): boolean {
  return total > 0 && committed === total;
}

export function passLine({ total, committed, pr, checks, mergeTo }: PassLineFacts): PassLine {
  switch (pr.phase) {
    case PrPhase.Reviewing:
      return plain('Reviewing the committed pages…');
    case PrPhase.Opening:
      return plain('Opening the pull request…');
    case PrPhase.Held:
      return plain('The review found things · fix them, or open anyway.');
    case PrPhase.Open: {
      const link = {
        url: pr.url ?? '',
        label: `Pull request ${prName(pr.url ?? '').replace('PR ', '')}`,
      };
      const tail =
        checks === 'running'
          ? ' · checks running'
          : checks === 'passed'
            ? ' · checks passed'
            : checks === 'failed'
              ? ' · checks failed'
              : '';
      return { text: tail, link, failed: checks === 'failed' };
    }
    case PrPhase.None:
    case PrPhase.Ready:
      if (committed === 0)
        return plain(
          total === 1
            ? 'Commit the page when you’re happy with it.'
            : 'Commit each page you’re happy with.',
        );
      if (allCommitted(total, committed)) {
        const done = total === 1 ? 'Page committed' : 'All pages committed';
        return plain(
          mergeTo === null
            ? `${done} · open the pull request.`
            : `${done} · Merge to ${mergeTo} lands the pass.`,
        );
      }
      return plain(`${String(committed)} of ${String(total)} committed · the rest can follow.`);
  }
}
