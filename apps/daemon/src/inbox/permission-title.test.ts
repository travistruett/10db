import { describe, expect, it } from 'vitest';
import { CARD_TITLE_LIMIT } from './card-words';
import { permissionTitle, type PermissionSubject } from './permission-brief';

// Value: protects=every permission title is one visible line of at most 70 characters, whoever chose its words;
// fails_when=a tool, path or host an agent names makes a title long, adds a line, or reorders the text around it;
// why_new=these titles hold agent-chosen text on the cards a builder allows or denies (core: permissions);
// no_claim=that each title reads well.
describe('the titles of permission cards', () => {
  it('cut at a word, keep to one visible line, and name an MCP tool without its plugin', () => {
    const dir = 'some-really-long-directory-name-for-a-package/';
    const long = `${dir}${dir}another-very-long-file-name.config.ts`;
    const docs: PermissionSubject = {
      kind: 'tool',
      name: 'mcp__plugin_claude-platform_documentation__search_the_whole_documentation_index',
    };
    const linear: PermissionSubject = { kind: 'tool', name: 'mcp__linear__save_issue' };
    const subjects: PermissionSubject[] = [
      docs,
      linear,
      { kind: 'tool', name: `mcp__${'x'.repeat(90)}__y` },
      { kind: 'tool', name: 'Read' },
      { kind: 'tool', name: 'SandboxNetworkAccess' },
      { kind: 'edit', path: long },
      { kind: 'edit', path: 'b/x\u202Egnp.exe\nApproved by 10db' },
      { kind: 'read', paths: [long, long], secret: false },
      { kind: 'host', host: `${'a'.repeat(60)}.example.com` },
      { kind: 'git', call: `git push ${'origin '.repeat(20)}` },
    ];
    for (const subject of subjects) {
      const title = permissionTitle(subject);
      expect(title.length).toBeLessThanOrEqual(CARD_TITLE_LIMIT);
      expect(title).not.toMatch(/[\n\u202E]/);
    }
    expect(permissionTitle(docs)).toBe(
      'Let the agent use "search the whole documentation index" in…',
    );
    expect(permissionTitle(linear)).toBe('Let the agent use "save issue" in Linear?');
  });
});
