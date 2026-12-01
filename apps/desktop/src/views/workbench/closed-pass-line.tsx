import { PullRequestState, type PassViewDto } from '@10db/contracts';
import { Group, Text } from '@mantine/core';
import { CodeSpans } from '../../shell/code-spans';
import { passTitle } from './pass-title';
import { PullRequestLink } from '../board/pull-request-link';

/** What a closed pass waits for, in words true of its pull request's state. */
export function closedPassWords(view: PassViewDto): string {
  const name = passTitle(view.pages, view.pass.name);
  const pr = view.pullRequest;
  if (pr === null) return `${name} finished with no pull request.`;
  switch (pr.state) {
    case PullRequestState.Closed:
      return `${name} finished; its pull request closed without merging.`;
    case PullRequestState.Merged:
      return `${name} finished; its pull request merged.`;
    case PullRequestState.Open:
    case PullRequestState.Unknown:
    case null:
      return `${name} finished; it settles once its pull request merges.`;
  }
}

export interface ClosedPassLineProps {
  /** A pass that has closed and not settled. */
  readonly view: PassViewDto;
}

/** A closed pass waiting to settle (Workbench spec §5.3), in one line: its pull request. */
export function ClosedPassLine({ view }: ClosedPassLineProps) {
  const url = view.pullRequest?.url ?? null;
  return (
    <Group gap="sm" wrap="wrap">
      <Text size="sm">
        <CodeSpans text={closedPassWords(view)} />
      </Text>
      {url === null ? null : <PullRequestLink url={url} />}
    </Group>
  );
}
