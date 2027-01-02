/**
 * What the fake answers when Knowledge's interviews ask it something, for the e2e: one subject, two questions, and one
 * rule from the builder's own words. Null for a prompt that is none of these.
 */
export function scriptedInterviewAnswer(prompt: string): string | null {
  if (!prompt.startsWith('A builder runs a software project with coding agents.')) return null;
  // The evidence a subject can rest on differs from run to run, so it names everything it was shown.
  const shown = [...prompt.matchAll(/^(\d+)\. \[/gm)].map((line) => Number(line[1]));
  if (/^Propose up to /m.test(prompt))
    return JSON.stringify([
      {
        title: 'How Greetings Are Written',
        reason: 'Agents choose the words of a greeting, and nothing says which you want.',
        evidence: shown,
      },
    ]);
  if (/^You are preparing the interview below/m.test(prompt))
    return '{"files": [], "searches": []}';
  if (/^Write the 4 to /m.test(prompt))
    return JSON.stringify([
      {
        ask: 'May a greeting use the person’s first name?',
        why: 'One greeting does and one doesn’t.',
        evidence: shown.slice(0, 1),
        options: [
          { label: 'Always', type: 'rule', record: 'A greeting uses the person’s first name' },
          { label: 'Never', type: 'rule', record: 'A greeting never uses a name' },
        ],
      },
      { ask: 'When is an exclamation mark fine?', evidence: shown.slice(0, 1) },
    ]);
  if (/^Answers:$/m.test(prompt))
    return JSON.stringify([
      { n: 2, type: 'preference', record: 'Exclamation marks are kept for good news' },
      { n: 1, type: 'rule', record: 'A greeting uses the person’s first name' },
    ]);
  return null;
}
