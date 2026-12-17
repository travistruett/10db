import { describe, expect, it } from 'vitest';
import { MATCH_FIRST_LINE, readMatchAnswer, teamKeysOf } from './issue-match';

const found = (over: Record<string, unknown> = {}) =>
  `${MATCH_FIRST_LINE}\n${JSON.stringify({
    id: 'AMP-56',
    issueId: 'iss-56',
    url: 'https://linear.app/ampsio/issue/AMP-56',
    confident: true,
    ...over,
  })}`;
/** What Linear answered the run's `list_issues`. */
const SEEN = ['[{"id":"iss-56","identifier":"AMP-56","title":"Search"}]'];
const mcpIssue = {
  id: 'AMP-56',
  uuid: '6cfd4cc9-8c77-4d12-a865-5192eca01649',
  url: 'https://linear.app/ampsio/issue/AMP-56',
};

describe('readMatchAnswer', () => {
  const rows: [string, string | undefined, readonly string[], string | null][] = [
    ['a confident issue Linear showed', found(), SEEN, 'AMP-56'],
    [
      'a Linear MCP page with the key in id and the issue id in uuid',
      found({ issueId: mcpIssue.uuid }),
      [JSON.stringify({ issues: [mcpIssue] })],
      'AMP-56',
    ],
    [
      'a contradictory key alongside a matching uuid',
      found({ issueId: mcpIssue.uuid }),
      [JSON.stringify({ ...mcpIssue, identifier: 'AMP-57' })],
      null,
    ],
    [
      'a contradictory uuid beside an otherwise matching id and identifier',
      found(),
      [JSON.stringify({ ...mcpIssue, identifier: 'AMP-56', id: 'iss-56' })],
      null,
    ],
    [
      'the same in a code fence',
      `${MATCH_FIRST_LINE}\n\`\`\`json\n${found().split('\n')[1] ?? ''}\n\`\`\``,
      SEEN,
      'AMP-56',
    ],
    [
      'an issue Linear never showed the run',
      found(),
      ['[{"id":"iss-9","identifier":"AMP-9"}]'],
      null,
    ],
    ['a key Linear showed with another issue id', found({ issueId: 'iss-57' }), SEEN, null],
    [
      'the key of one issue Linear showed and the id of another',
      found({ issueId: 'iss-1' }),
      ['{"issues":[{"id":"iss-1","identifier":"AMP-1"},{"id":"iss-56","identifier":"AMP-56"}]}'],
      null,
    ],
    [
      'a key that is only part of the key Linear showed',
      found({ id: 'AMP-5', url: 'https://linear.app/ampsio/issue/AMP-5' }),
      SEEN,
      null,
    ],
    [
      'a url other than the one Linear showed for the issue',
      found({ url: 'https://linear.app/ampsio/issue/AMP-57' }),
      ['{"id":"iss-56","identifier":"AMP-56","url":"https://linear.app/ampsio/issue/AMP-56"}'],
      null,
    ],
    [
      'an issue Linear showed with its url, nested in a page',
      found(),
      [
        '{"data":{"nodes":[{"id":"iss-56","identifier":"AMP-56","url":"https://linear.app/ampsio/issue/AMP-56"}]}}',
      ],
      'AMP-56',
    ],
    ['an unsure match', found({ confident: false }), SEEN, null],
    ['a url off linear.app', found({ url: 'https://evil.example/AMP-56' }), SEEN, null],
    ['no match', `${MATCH_FIRST_LINE}\n{"none":"nothing open asks for this"}`, SEEN, null],
    ['an answer without the first line', found().split('\n')[1], SEEN, null],
    ['no answer', undefined, SEEN, null],
    ['a field the shape lacks', found({ team: 'AMP' }), SEEN, null],
  ];
  it.each(rows)('%s', (_name, said, seen, linked) => {
    const outcome = readMatchAnswer(said, seen);
    expect(outcome.kind === 'link' ? outcome.link.id : null).toBe(linked);
  });

  it('says why when none matches', () => {
    expect(
      readMatchAnswer(`${MATCH_FIRST_LINE}\n{"none":"nothing open asks for this"}`, SEEN),
    ).toEqual({
      kind: 'none',
      reason: 'nothing open asks for this',
    });
  });
});

describe('teamKeysOf', () => {
  it('takes each team key once from issue keys', () => {
    expect(teamKeysOf(['AMP-1', 'amp-2', 'ENG-30', 'not a key'])).toEqual(['AMP', 'ENG']);
  });
});
