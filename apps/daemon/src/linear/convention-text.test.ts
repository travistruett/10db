import { describe, expect, it } from 'vitest';
import { conventionPrompt, linearSections, parseConventionAnswer } from './convention-text';

const AGENT_OS = [
  '# Agent OS',
  '',
  'How agents work in this repository.',
  '',
  '## Branches',
  '',
  'Work lands on `build`, and `main` is released from it.',
  '',
  '## The Linear mirror',
  '',
  'Every task has a Linear issue, and its status mirrors the work:',
  '',
  '- While work runs, the issue is In Progress.',
  "- When it lands on build, the issue moves to In Review with the 'Ready for Release' label.",
  "- While it waits on someone, the issue goes back to Backlog with the 'Waiting for Input' label.",
  '',
  '### Labels',
  '',
  'Labels are added, never removed by hand.',
  '',
  '## Releases',
  '',
  'A release is cut from build every Friday.',
].join('\n');

const FILES = [
  { path: 'README.md', text: '# Ampsio\n\nThe app.\n' },
  { path: 'docs/development/agent-os.md', text: AGENT_OS },
];

const ANSWER = `Here is what the docs say.
{"source": "docs/development/agent-os.md", "steps": {
  "started": {"state": "In Progress", "label": null},
  "landed": {"state": "In Review", "label": "Ready for Release"},
  "waiting": {"state": "Backlog", "label": "Waiting for Input"}
}}`;

describe('the Linear convention read from docs', () => {
  it('keeps only the section that names Linear, nested headings included', () => {
    const sections = linearSections(FILES);
    expect(sections.map((s) => s.path)).toEqual(['docs/development/agent-os.md']);
    const text = sections[0]?.text ?? '';
    expect(text).toContain('## The Linear mirror');
    expect(text).toContain('Labels are added');
    expect(text).not.toContain('Work lands on');
    expect(text).not.toContain('cut from build');
    expect(conventionPrompt(sections)).toContain('The Linear mirror');
  });

  it("parses the model's answer into a convention from a file it was given", () => {
    expect(parseConventionAnswer(ANSWER, ['docs/development/agent-os.md'])).toEqual({
      source: 'docs/development/agent-os.md',
      convention: {
        started: { state: 'In Progress', label: null },
        landed: { state: 'In Review', label: 'Ready for Release' },
        waiting: { state: 'Backlog', label: 'Waiting for Input' },
      },
    });
  });

  it('refuses a source it was not given, an empty convention and a malformed answer', () => {
    expect(parseConventionAnswer(ANSWER, ['README.md'])).toBeNull();
    expect(parseConventionAnswer('{"source": "README.md", "steps": {}}', ['README.md'])).toBeNull();
    expect(
      parseConventionAnswer('{"source": "README.md", "steps": {"landed": {"state": 3}}}', [
        'README.md',
      ]),
    ).toBeNull();
    expect(parseConventionAnswer('no json here', ['README.md'])).toBeNull();
  });
});
