import { describe, expect, it } from 'vitest';
import { toolsListing } from './claude-tools-listing';

describe('toolsListing', () => {
  it("names the tools gained and lost between two releases, never an MCP server's", () => {
    const listing = toolsListing(
      { version: '1.0.0', sha512: 'sha512-a', tools: ['Read', 'Gone', 'mcp__mine__send'] },
      { version: '1.1.0', sha512: 'sha512-b', tools: ['Zed', 'Read', 'Added', 'mcp__other__get'] },
    );
    expect(listing).toEqual({
      from: { version: '1.0.0', sha512: 'sha512-a' },
      to: { version: '1.1.0', sha512: 'sha512-b' },
      added: ['Added', 'Zed'],
      removed: ['Gone'],
      tools: ['Added', 'Read', 'Zed'],
    });
  });
});
