/**
 * The agent CLIs 10db runs. Each pin here is the reviewed floor: the release whose checksum is
 * recorded in the repository after the tool's live test passed (`TENDB_LIVE_CODEX=1
 * test/codex.live.test.ts`, `TENDB_LIVE_CLAUDE=1 src/sessions/claude-adapter.live.test.ts`), and
 * the major version 10db runs. A later minor or patch release of the same major is adopted by the
 * daemon itself, checked against the registry's checksum (`agent-updates.ts`); a new major is adopted
 * only by changing a version and its checksum here. Renovate opens that change for majors only
 * (`renovate.json`); the two lines of each pin stay adjacent so its pattern finds both. A Claude Code
 * change also brings its tool list to review (`TENDB_LIVE_CLAUDE=1 pnpm --filter @10db/daemon
 * review:claude-tools`, `guard/reviewed-tools.ts`).
 */

/** The Codex release the ChatGPT-plan checks and the app-server protocol 10db reads were verified on. */
export const CODEX_VERIFIED_ON = '0.174.0';
export const CODEX_SHA512 =
  'sha512-ie0JZzv1LN9jfbD8qNHYFSFNKdcaupfzHyxlXEyIpmyImAOq3Hf5Gj0FvQybgPIj7whAbypDM7Ym8ykf2AVANA==';

/** The Claude Code release the account variables and `accountInfo()` fields were verified on (spike 12). */
export const CLAUDE_CODE_VERIFIED_ON = '2.1.336';
export const CLAUDE_CODE_SHA512 =
  'sha512-ZqtLhiHjmz9KSa4ykB2PCEkAd1O70G+4idkKRCHRhSVGVz5ln5HWXd0TtlNohjjM2FgBOE4ja1bpSRppgrDPnw==';

export const AgentTool = { Claude: 'claude', Codex: 'codex' } as const;
export type AgentTool = (typeof AgentTool)[keyof typeof AgentTool];

/** One release 10db fetches, checks against a recorded checksum and runs from its own read-only copy. */
export interface PinnedRelease {
  /** The copy's folder name starts with it: `<tool>-<version>-<platform>`. */
  readonly tool: string;
  /** What the builder reads: "Claude Code", "Codex", "Chromium for pictures". */
  readonly label: string;
  readonly version: string;
  /** The download's checksum as npm records it: `sha512-` and the base64 digest. */
  readonly sha512: string;
  readonly tarballUrl: string;
  /** How much of the download is kept: the member to extract and the leading path parts it drops. */
  readonly member: string;
  readonly strip: number;
  /** The executable inside what is kept. */
  readonly executable: string;
}

export interface AgentPin extends PinnedRelease {
  readonly tool: AgentTool;
  /** The registry document of the newest release, polled for a release to adopt. */
  readonly latestUrl: string;
}

/** The only platform a 10db release runs on (Apple Silicon); npm names its builds `darwin-arm64`. */
export const AGENT_PLATFORM = 'darwin-arm64';

/**
 * The registry document of one release's darwin-arm64 build, which carries the checksum npm records
 * for its download (`dist.integrity`), and the version that document names. Codex publishes its builds
 * as versions of its own package; Claude Code as a package of their own.
 */
export function registryDoc(
  tool: AgentTool,
  version: string,
): { readonly url: string; readonly version: string } {
  switch (tool) {
    case AgentTool.Codex:
      return {
        url: `https://registry.npmjs.org/@openai/codex/${version}-${AGENT_PLATFORM}`,
        version: `${version}-${AGENT_PLATFORM}`,
      };
    case AgentTool.Claude:
      return {
        url: `https://registry.npmjs.org/@anthropic-ai/claude-code-${AGENT_PLATFORM}/${version}`,
        version,
      };
  }
}

/** The release `version` of `tool`, whose download must have the checksum `sha512`. */
export function agentRelease(tool: AgentTool, version: string, sha512: string): AgentPin {
  switch (tool) {
    case AgentTool.Codex:
      return {
        tool,
        label: 'Codex',
        version,
        sha512,
        tarballUrl: `https://registry.npmjs.org/@openai/codex/-/codex-${version}-${AGENT_PLATFORM}.tgz`,
        latestUrl: 'https://registry.npmjs.org/@openai/codex/latest',
        member: 'package/vendor/aarch64-apple-darwin',
        strip: 3,
        executable: 'bin/codex',
      };
    case AgentTool.Claude:
      return {
        tool,
        label: 'Claude Code',
        version,
        sha512,
        tarballUrl: `https://registry.npmjs.org/@anthropic-ai/claude-code-${AGENT_PLATFORM}/-/claude-code-${AGENT_PLATFORM}-${version}.tgz`,
        latestUrl: 'https://registry.npmjs.org/@anthropic-ai/claude-code/latest',
        member: 'package/claude',
        strip: 1,
        executable: 'claude',
      };
  }
}

export const AGENT_PINS: Readonly<Record<AgentTool, AgentPin>> = {
  [AgentTool.Codex]: agentRelease(AgentTool.Codex, CODEX_VERIFIED_ON, CODEX_SHA512),
  [AgentTool.Claude]: agentRelease(AgentTool.Claude, CLAUDE_CODE_VERIFIED_ON, CLAUDE_CODE_SHA512),
};
