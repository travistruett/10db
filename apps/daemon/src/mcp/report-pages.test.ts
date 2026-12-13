import { PageStory, StoryStatus } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { judgeStories } from './report-pages';

const AREAS = ['/settings', '/people/[id]'];
const SECRET = 'flagged-words-in-text';
const flagged = (text: string): boolean => text.includes(SECRET);

const story = (route: string, step: unknown): PageStory =>
  PageStory.parse({ route, steps: [step] });
const click = (caption: string, name = 'Save') => ({
  action: 'click',
  target: { role: 'button', name },
  caption,
});

describe('judgeStories', () => {
  it.each([
    {
      name: 'a route that is not kept',
      story: story('/people/42', click('Save it')),
      accepted: ['/settings'],
      why: 'not kept',
    },
    {
      name: 'a goto off the page areas',
      story: story('/settings', { action: 'goto', route: '/admin/delete', caption: 'Go' }),
      accepted: ['/settings'],
      why: 'Step 1 (goto)',
    },
    {
      name: 'a flagged caption',
      story: story('/settings', click(`Use ${SECRET}`)),
      accepted: ['/settings'],
      why: 'Step 1 (click)',
    },
    {
      name: 'a flagged value',
      story: story('/settings', {
        action: 'fill',
        target: { label: 'Key' },
        value: SECRET,
        caption: 'Type a key',
      }),
      accepted: ['/settings'],
      why: 'Step 1 (fill)',
    },
    {
      name: 'a flagged target name',
      story: story('/settings', click('Save it', SECRET)),
      accepted: ['/settings'],
      why: 'Step 1 (click)',
    },
    {
      // A click alone can leave any page resting: only a target that is waited for proves the change.
      name: 'a story that does not end on what shows the change',
      story: story('/settings', click('Save it')),
      accepted: ['/settings'],
      why: 'end with a wait_for',
    },
  ])('refuses $name and never quotes it', ({ story: s, accepted, why }) => {
    const out = judgeStories({ stories: [s], accepted, areaRoutes: AREAS, flagged });
    expect(out.kept).toEqual([]);
    expect(out.refused).toHaveLength(1);
    expect(out.refused[0]).toMatchObject({ status: StoryStatus.Refused });
    expect(out.refused[0]?.why).toContain(why);
    expect(JSON.stringify(out.refused)).not.toContain(SECRET);
  });

  it('keeps a story on its route in kept form', () => {
    const out = judgeStories({
      stories: [
        PageStory.parse({
          route: '/people/42?x=1',
          steps: [
            click('Save it'),
            { action: 'wait_for', target: { text: 'Saved' }, caption: 'It is saved' },
          ],
        }),
      ],
      accepted: ['/people/42'],
      areaRoutes: AREAS,
      flagged,
    });
    expect(out.refused).toEqual([]);
    expect(out.kept.map((k) => k.route)).toEqual(['/people/42']);
  });
});
