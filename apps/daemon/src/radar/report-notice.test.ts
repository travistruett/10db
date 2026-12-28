import { describe, expect, it } from 'vitest';
import { reportName } from './report-notice';

// Report cards titled by a bare URL once told the builder nothing.
describe('what a radar report is called', () => {
  const brief = 'The vendor dropped the old API in 4.2. Two of our calls break.';

  it('names a link by the first sentence of its brief, and keeps a topic name or a non-link input', () => {
    const url = 'https://example.com/changelog';
    expect(reportName({ input: url, brief }, null)).toBe('The vendor dropped the old API in 4.2.');
    expect(reportName({ input: url, brief: null }, null)).toBe(url);
    expect(reportName({ input: url, brief: '  ' }, null)).toBe(url);
    expect(reportName({ input: 'https://example.com', brief }, 'Vendor changes')).toBe(
      'Vendor changes',
    );
    expect(reportName({ input: 'Should the  lane list\nfewer entries?', brief }, null)).toBe(
      'Should the lane list fewer entries?',
    );
  });
});
