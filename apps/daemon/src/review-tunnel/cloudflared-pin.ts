import type { PinnedRelease } from '../environment';

/**
 * `cloudflared` 2026.11.2 for Apple Silicon, the one platform 10db runs on. GitHub's release API
 * publishes these SHA-256 digests:
 *
 * - darwin-arm64: f6d58eeec91ad1ec5fd1f7e4a587303772929b2625be5d24068033851c36ff55
 * - darwin-amd64: 6153d9ec629174882a3adbff2f7dc5a24b4f3bdd7ccc38eaa84fba26eb890311
 *
 * `PinnedRelease` checks a `sha512`, so it was taken from a download whose SHA-256 matched the
 * published arm64 digest. A bump is a pull request of its own whose live road check passed.
 */
export const CLOUDFLARED_PIN: PinnedRelease = {
  tool: 'cloudflared',
  label: 'cloudflared for review links',
  version: '2026.11.2',
  sha512:
    'sha512-tsU83O32aTiRcpQi95A+2cRwQyxg38+EwNRnY7afjQ8+huKE28am8ZxFP4ib8VbE1CpzQCSykIn9jZr8DQbBdQ==',
  tarballUrl:
    'https://github.com/cloudflare/cloudflared/releases/download/2026.11.2/cloudflared-darwin-arm64.tgz',
  member: 'cloudflared',
  strip: 0,
  executable: 'cloudflared',
};
