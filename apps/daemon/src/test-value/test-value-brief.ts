import { TestValueVerdict, type TestRef, type TestValueFlag } from './test-value-ask';

const place = (ref: TestRef): string => `${ref.file}:${String(ref.line)}`;

/** How a verdict reads in a sentence, with the test it names. */
function verdictText(flag: TestValueFlag): string {
  const where = flag.existing === null ? '' : `${place(flag.existing)} "${flag.existing.name}"`;
  switch (flag.verdict) {
    case TestValueVerdict.FoldInto:
      return `Fold into ${where}`;
    case TestValueVerdict.DuplicateOf:
      return `Duplicate of ${where}`;
    case TestValueVerdict.MoveCheaper:
      return 'Could be a test on a cheaper level';
  }
}

/** What the reviewer's brief says about the judge's answers other than keep; none when there are none. */
export function testValueBrief(flags: readonly TestValueFlag[]): string | null {
  if (flags.length === 0) return null;
  const rows = flags.map(
    (f) =>
      `- ${place(f.test)} "${f.test.name}": ${verdictText(f)} (confidence ${f.confidence.toFixed(2)})`,
  );
  return [
    'A judge read the tests this change added against the tests beside them and would not keep these. It is input, not a finding: check each against the change, and reject for one only when you would reject for it without the judge. A real problem that does not block goes in findings with blocking: false.',
    ...rows,
  ].join('\n');
}
