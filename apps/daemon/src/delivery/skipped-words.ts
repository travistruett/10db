import type { CardBrief } from '@10db/contracts';
import { fitSentence } from '../inbox';

const callsOf = (n: number): string => `${String(n)} ${n === 1 ? 'call' : 'calls'}`;

/**
 * The card's title: a question only while the card asks and an answer runs calls, so it counts the calls that
 * can be run; any other card says how many were skipped, which is every call listed.
 */
export function skippedTitle(
  settingsOnly: boolean,
  skipped: number,
  runnable: number,
  asks: boolean,
): string {
  if (settingsOnly) return 'A task changed settings files that run programs';
  if (asks && runnable > 0)
    return `Run ${runnable === 1 ? 'the call' : `the ${String(runnable)} calls`} skipped while you were away?`;
  if (skipped === 0) return 'Calls were skipped while you were away';
  return `${skipped === 1 ? 'A call was' : `${String(skipped)} calls were`} skipped while you were away`;
}

/** What a skipped-calls card opens with: its sentence counts every call skipped, whether or not one can be run. */
export function skippedBrief(input: {
  readonly settingsOnly: boolean;
  readonly skipped: number;
  readonly listsConfig: boolean;
  readonly asks: boolean;
}): CardBrief {
  const calls = callsOf(input.skipped);
  const settings = ' It also changed settings files, listed below.';
  if (input.settingsOnly)
    return {
      happened:
        'Files that run programs on this Mac were changed, and 10db skipped no calls. Dismiss only acknowledges this.',
      yours: 'Only you can say whether settings files that run programs stay as they are.',
      did: ['Listed the settings files the task changed.'],
      ifLeft: 'Stays here until the task is done. The files and permissions stay as they are.',
    };
  return {
    happened: fitSentence(
      input.asks
        ? `The task needed ${calls} that none of your rules covers, and nobody was there to say yes.${input.listsConfig ? settings : ''}`
        : `${calls} the task needed ${input.skipped === 1 ? 'was' : 'were'} skipped; Run These Now in its drawer runs the ones that can be.`,
    ),
    yours:
      'Only you can allow a call outside your rules, so 10db skipped it rather than guess while you were away.',
    did: [`Skipped ${calls} and listed them below.`],
    ifLeft: "Stays here until the task is done. The skipped calls stay in the task's drawer.",
  };
}
