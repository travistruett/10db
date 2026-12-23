import { expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { createPublishedRelease } from './published-release';

const RUNNING = 'a'.repeat(40);
const LATEST = 'b'.repeat(40);
const REPO = 'o/r';

it('follows the latest release with no account, asking at most once an hour', async () => {
  const clock = new ManualClock();
  const asked: { url: string; headers: unknown }[] = [];
  const answers: Record<string, () => Response> = {
    'https://github.com/o/r/releases/latest/download/release.json': () =>
      Response.json({ tag: 'v9.9.9', commit: LATEST }),
    [`https://api.github.com/repos/o/r/compare/${RUNNING}...${LATEST}`]: () =>
      Response.json({
        status: 'ahead',
        commits: [{ commit: { message: 'fix(daemon): keep lanes going\n\nWhy.' } }],
      }),
    [`https://api.github.com/repos/o/r/compare/${LATEST}...${RUNNING}`]: () =>
      Response.json({ status: 'behind', commits: [] }),
  };
  const release = createPublishedRelease({
    clock,
    fetch: (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      asked.push({ url, headers: init?.headers });
      return Promise.resolve(answers[url]?.() ?? new Response('', { status: 404 }));
    },
  });

  expect(await release.headOf(REPO)).toBe(LATEST);
  expect(await release.headOf(REPO)).toBe(LATEST);
  expect(asked).toHaveLength(1);
  clock.advance(60 * 60_000);
  await release.headOf(REPO);
  expect(asked).toHaveLength(2);

  expect(await release.isAhead(REPO, RUNNING, LATEST)).toBe(true);
  expect(await release.commitSubjects(REPO, RUNNING, LATEST)).toEqual([
    'fix(daemon): keep lanes going',
  ]);
  expect(asked).toHaveLength(3);
  // A release taken back leaves an older one as the latest, which is no update.
  expect(await release.isAhead(REPO, LATEST, RUNNING)).toBe(false);
  expect(await release.isAhead(REPO, 'c'.repeat(40), LATEST)).toBe(false);
  expect(asked.every(({ headers }) => headers === undefined)).toBe(true);

  answers['https://github.com/o/r/releases/latest/download/release.json'] = () =>
    new Response('busy', { status: 503 });
  clock.advance(60 * 60_000);
  await expect(release.headOf(REPO)).rejects.toThrow('HTTP 503');

  // The API's limit is by the hour, so a refusal is not answered with a request every minute.
  const pair = `https://api.github.com/repos/o/r/compare/${RUNNING}...${'d'.repeat(40)}`;
  answers[pair] = () => new Response('', { status: 403 });
  const before = asked.length;
  await expect(release.isAhead(REPO, RUNNING, 'd'.repeat(40))).rejects.toThrow('limiting');
  await expect(release.isAhead(REPO, RUNNING, 'd'.repeat(40))).rejects.toThrow('limiting');
  expect(asked).toHaveLength(before + 1);
  answers[pair] = () => Response.json({ status: 'ahead', commits: [] });
  clock.advance(10 * 60_000);
  expect(await release.isAhead(REPO, RUNNING, 'd'.repeat(40))).toBe(true);
});
