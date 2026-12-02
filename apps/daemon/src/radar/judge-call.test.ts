import { ResearchSearchMode } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { judgeHookCall, type HookInput } from '../sessions';
import type { ShapeAccess } from '../shape';
import { judgeRadarCall } from './judge-call';

type Spec = Parameters<typeof judgeHookCall>[0];

const NEVER = new AbortController().signal;
const ALLOW_ALL: Spec = {
  preToolUse: () => ({ decision: 'allow' }),
  canUseTool: () => Promise.resolve({ behavior: 'allow' }),
};

// Codex's web tool reaches the hook as `webrun`; a Radar run with live search judges each page and query as it
// judges Claude's WebFetch and WebSearch.
describe("Codex's web tool in a Radar run", () => {
  const access: ShapeAccess = {
    checkout: '/w/repo',
    home: '/Users/b',
    protectedReads: [],
    filesDir: '/d/radar/r1',
    sandboxRoots: [],
  };
  const radar = (mode: ResearchSearchMode): Spec => ({
    ...ALLOW_ALL,
    preToolUse: (req) =>
      judgeRadarCall({ toolName: req.toolName, toolInput: req.input, cwd: req.cwd }, access, mode),
  });
  const web = (tool_input: unknown): HookInput => ({ tool_name: 'webrun', tool_input });
  const open = { open: [{ ref_id: 'https://docs.djangoproject.com/en/6.1/releases/6.1/' }] };

  it('allows a public https page and a query, and refuses what the judge would', async () => {
    const live = radar(ResearchSearchMode.CodexLive);
    expect(await judgeHookCall(live, web(open), NEVER)).toEqual({ allow: true });
    expect(
      await judgeHookCall(live, web({ search_query: [{ q: 'django 6.1 release notes' }] }), NEVER),
    ).toEqual({ allow: true });
    for (const input of [
      { open: [{ ref_id: 'http://docs.djangoproject.com/' }] },
      { open: [{ ref_id: 'https://localhost/admin' }] },
      { open: [{ ref_id: 'file:///etc/passwd' }] },
      { open: [{ ref_id: 'https://docs.djangoproject.com/' }], weather: [{ location: 'x' }] },
    ])
      expect(await judgeHookCall(live, web(input), NEVER)).toMatchObject({ allow: false });
    expect(await judgeHookCall(radar(ResearchSearchMode.None), web(open), NEVER)).toMatchObject({
      allow: false,
    });
  });
});
