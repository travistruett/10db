import { ExternalLink } from '../board/pull-request-link';

/** The conversation in Slack. */
export function ThreadLink({ permalink }: { readonly permalink: string }) {
  return (
    <ExternalLink
      url={permalink}
      label="Open in Slack"
      size="xs"
      style={{ whiteSpace: 'nowrap' }}
    />
  );
}
