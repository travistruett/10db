import { ResearchSearchMode } from '@10db/contracts';
import { expect, it } from 'vitest';
import type { ShapeAccess } from '../shape';
import { judgeRadarCall } from './judge-call';

const access: ShapeAccess = {
  checkout: '/w/repo',
  home: '/Users/b',
  protectedReads: [],
  filesDir: '/d/radar/r1',
  sandboxRoots: [],
};
const fetch = {
  toolName: 'WebFetch',
  toolInput: { url: 'https://docs.djangoproject.com/en/6.1/releases/6.1/' },
};

it("judges a Codex run's web call as a Claude run's, and refuses it where the run has no web", () => {
  expect(judgeRadarCall(fetch, access, ResearchSearchMode.CodexLive)).toEqual({
    decision: 'allow',
  });
  expect(judgeRadarCall(fetch, access, ResearchSearchMode.None)).toMatchObject({
    decision: 'deny',
  });
});
