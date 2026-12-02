import { describe, expect, it } from 'vitest';
import { reportName } from './report-notice';

// Value: protects=a radar report's card is titled by what it found when its input is a link;
// fails_when=a URL becomes a card title again, or a question input stops naming its report;
// why_new=escaped noise: report cards titled by a bare URL told the builder nothing;
// no_claim=how the card renders
describe('what a radar report is called', () => {
  const brief = 'The vendor dropped the old API in 4.2. Two of our calls break.';

  it('names a link by the first sentence of its brief, and keeps the link when there is no brief', () => {
    const url = 'https://example.com/changelog';
    expect(reportName({ input: url, brief }, null)).toBe('The vendor dropped the old API in 4.2.');
    expect(reportName({ input: url, brief: null }, null)).toBe(url);
    expect(reportName({ input: url, brief: '  ' }, null)).toBe(url);
  });

  it('keeps a topic name, and an input that is not a link', () => {
    expect(reportName({ input: 'https://example.com', brief }, 'Vendor changes')).toBe(
      'Vendor changes',
    );
    expect(reportName({ input: 'Should the  lane list\nfewer entries?', brief }, null)).toBe(
      'Should the lane list fewer entries?',
    );
  });
});
