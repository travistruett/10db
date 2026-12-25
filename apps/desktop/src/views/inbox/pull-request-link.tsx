import { ExternalLink } from '../board/pull-request-link';

/** A held card's pull request on GitHub. */
export function PullRequestLink({ url }: { readonly url: string }) {
  return (
    <ExternalLink url={url} label="Open the Pull Request" style={{ overflowWrap: 'anywhere' }} />
  );
}
