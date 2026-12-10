import { LandingProtection } from '@10db/contracts';
import { Anchor, Text } from '@mantine/core';
import { useProjects } from '../../daemon/queries';

/** The words under When Checks Pass on how the project's base branch lands pull requests. */
export function landingLineText(protection: LandingProtection, base: string): string {
  switch (protection) {
    case LandingProtection.MergeQueue:
      return "Lands through GitHub's merge queue.";
    case LandingProtection.UpToDate:
      return `Lands one pull request at a time, each tested on the latest ${base}.`;
    case LandingProtection.None:
      return `Two pull requests can each pass their checks, then break ${base} together. Turn on "Require branches to be up to date" for ${base} in GitHub.`;
    case LandingProtection.Unknown:
      return `Couldn't read ${base}'s rules.`;
  }
}

/**
 * One read-only line: how the project's base lands pull requests, as GitHub's rules say. With no
 * rule it links to the repository's settings, where the builder turns one on.
 */
export function ProjectLandingLine({
  projectId,
  protection,
  base,
}: {
  readonly projectId: string;
  readonly protection: LandingProtection;
  readonly base: string;
}) {
  const projects = useProjects();
  const view = projects.data?.find((p) => p.id === projectId);
  const repo = [view?.currentBatch, ...(view?.openBatches ?? [])].find((b) => b?.repo)?.repo;
  return (
    <Text size="sm" c="dimmed" data-testid="landing-line">
      {landingLineText(protection, base)}
      {protection === LandingProtection.None && repo ? (
        <>
          {' '}
          <Anchor
            size="sm"
            href={`https://github.com/${repo}/settings/rules`}
            target="_blank"
            rel="noreferrer"
          >
            Rules
          </Anchor>
          {' · '}
          <Anchor
            size="sm"
            href={`https://github.com/${repo}/settings/branches`}
            target="_blank"
            rel="noreferrer"
          >
            Branch protection
          </Anchor>
        </>
      ) : null}
    </Text>
  );
}
