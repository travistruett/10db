import { ReleaseLevel, ReleaseSource, type TopicRelease } from '@10db/contracts';

// What an on-release topic does with the latest version its feed names. Pure: the version last seen, the latest
// and the smallest step that counts in, an action out; and the fixed words a release run is told.

export const ReleaseAction = { Seed: 'seed', Run: 'run', None: 'none' } as const;
export type ReleaseAction = (typeof ReleaseAction)[keyof typeof ReleaseAction];

/** The first major.minor.patch in a tag, so `v1.2.3`, `rust-v0.46.0` and SQLAlchemy's `rel_2_1_10` all parse. */
const SEMVER = /(\d+)(?:\.|(?<=^rel_\d+)_)(\d+)(?:\.|(?<=^rel_\d+_\d+)_)(\d+)/;

/** The biggest part of the version that differs from the last seen one; null when either is not semver. */
function stepOf(seen: string, latest: string): ReleaseLevel | null {
  const from = SEMVER.exec(seen);
  const to = SEMVER.exec(latest);
  if (from === null || to === null) return null;
  if (from[1] !== to[1]) return ReleaseLevel.Major;
  if (from[2] !== to[2]) return ReleaseLevel.Minor;
  return ReleaseLevel.Any;
}

/**
 * The first check of a topic records the current version without running, so a new topic does not fire on
 * today's release. After that a version that differs from the last seen one runs when its step from it is at
 * least `level`; a version that is not semver counts as any step, so it always runs.
 */
export function releaseAction(
  seen: string | null,
  latest: string,
  level: ReleaseLevel,
): ReleaseAction {
  if (seen === null) return ReleaseAction.Seed;
  if (seen === latest) return ReleaseAction.None;
  const step = stepOf(seen, latest);
  if (step === null || level === ReleaseLevel.Any) return ReleaseAction.Run;
  if (level === ReleaseLevel.Minor)
    return step === ReleaseLevel.Any ? ReleaseAction.None : ReleaseAction.Run;
  return step === ReleaseLevel.Major ? ReleaseAction.Run : ReleaseAction.None;
}

/** A version as a feed may give it: letters, digits and the marks releases use, nothing that could carry text. */
export const RELEASE_VERSION = /^[0-9A-Za-z.+_-]{1,64}$/;

/** The page that lists a project's releases, built from the name and never taken from a response. */
export function releasesUrl(release: TopicRelease): string {
  return release.source === ReleaseSource.Github
    ? `https://github.com/${release.name}/releases`
    : `https://www.npmjs.com/package/${release.name}?activeTab=versions`;
}

/** The one fixed line that names the releases a run covers in its first message. */
export function releaseLine(release: TopicRelease, from: string, to: string): string {
  return `New releases: ${release.name} ${from} \u2192 ${to} (${releasesUrl(release)}). Cover every release in that range, not only the latest.`;
}
