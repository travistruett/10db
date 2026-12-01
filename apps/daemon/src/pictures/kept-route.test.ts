import { AppUrl } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { landedRoute } from './kept-route.js';

const APP = AppUrl.parse('http://localhost:8800');
const AREAS = [
  '/people',
  '/people/[id]',
  '/settings?tab=general',
  '/projects/new',
  '/projects/[id]/edit',
];

describe('landedRoute', () => {
  it.each([
    ['http://localhost:8800/people?x=1#top', '/people'],
    ['http://localhost:8800/settings?tab=other', '/settings?tab=general'],
    ['http://localhost:8800/people/abc-9', '/people/abc-9'],
    ['http://localhost:8800/people/', '/people'],
    ['http://localhost:8800/settings/?tab=other', '/settings?tab=general'],
    ['http://localhost:8801/people', null],
    ['http://127.0.0.1:8800/people', null],
    ['https://localhost:8800/people', null],
    ['http://localhost:8800/admin', null],
    ['http://localhost:8800/projects/new/edit', null],
    ['about:blank', null],
    ['not a url', null],
  ])('%s is %s', (url, expected) => {
    expect(landedRoute(APP, url, AREAS)).toBe(expected);
  });
});
