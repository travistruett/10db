/**
 * The record `review:claude-tools` writes of what two Claude Code releases' `init` messages list: the
 * names gained and lost between them, and the newer release's list. MCP tools are left out, because
 * their names are the builder's own servers, not the release's.
 */
import { join } from 'node:path';

/** Where the listing is committed; only `review:claude-tools` writes it. */
export const CLAUDE_TOOLS_LISTING_FILE = join(
  import.meta.dirname,
  '../src/guard/reviewed-tools.listing.json',
);

const MCP_TOOL_PREFIX = 'mcp__';

export interface ListedRelease {
  readonly version: string;
  readonly sha512: string;
}

export interface ReleaseTools extends ListedRelease {
  readonly tools: readonly string[];
}

export interface ToolsListing {
  readonly from: ListedRelease;
  readonly to: ListedRelease;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  /** The `to` release's tools. */
  readonly tools: readonly string[];
}

function builtins(release: ReleaseTools): ReadonlySet<string> {
  return new Set(release.tools.filter((name) => !name.startsWith(MCP_TOOL_PREFIX)).sort());
}

export function toolsListing(from: ReleaseTools, to: ReleaseTools): ToolsListing {
  const before = builtins(from);
  const after = builtins(to);
  return {
    from: { version: from.version, sha512: from.sha512 },
    to: { version: to.version, sha512: to.sha512 },
    added: [...after].filter((name) => !before.has(name)),
    removed: [...before].filter((name) => !after.has(name)),
    tools: [...after],
  };
}
