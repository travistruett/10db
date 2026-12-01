import { deferredProof, isTiming } from '@10db/contracts';

/**
 * The causes that put a criterion's proof in the builder's hands (`what-reaches-the-builder` spec §1, row 6): a
 * device, the host outside the sandbox, a sign-in. A session cannot produce that proof however many rounds it
 * gets, so sending the task back for it would only spend the fix budget. A closed table: a criterion that matches
 * none is one an agent can prove by running, reading or recording something in its own lane.
 */
const HANDS_CAUSES: readonly {
  readonly pattern: RegExp;
  readonly todo: string;
  /** Where the builder tries it, as the first words of a step of a quick test. */
  readonly where: string;
  /** A timing criterion under this cause is one a lane can take itself, so it is not the builder's to try. */
  readonly laneCanTime?: true;
}[] = [
  {
    pattern:
      /\b(?:real|physical|actual)\s+(?:device|iphone|ipad|phone)\b|\bon\s+(?:a|an|the|your)\s+(?:iphone|ipad|android|phone|device)\b|\btestflight\b/i,
    todo: 'Try it on your device',
    where: 'On your device',
  },
  {
    pattern:
      /\bon\s+(?:the|your)\s+(?:host|mac|machine)\b|\bhost\s+(?:command|machine|app)\b|\boutside\s+the\s+sandbox\b/i,
    todo: 'Run it on your Mac, outside the sandbox',
    where: 'On your Mac, outside the sandbox',
  },
  {
    pattern:
      /\b(?:signed|logged)[\s-]in\s+(?:as|to|with)\b|\bsign(?:ing)?[\s-]in\s+(?:to|with|as)\b|\blog(?:ging)?[\s-]in\s+(?:to|with|as)\b|\b(?:real|live)\s+(?:credentials?|account)\b|\b2fa\b/i,
    todo: 'Sign in yourself and try it',
    where: 'Signed in as yourself',
  },
  {
    pattern: /\blive\s+(?:run|deploy(?:ment)?)\b/i,
    todo: 'Try it in the live app',
    where: 'In the live app',
    // A run's time is read off the clock in the lane; only seeing it live needs the builder.
    laneCanTime: true,
  },
];

/** The cause that puts `criterion` in the builder's hands, or undefined when a session can prove it. */
function handsCause(criterion: string): (typeof HANDS_CAUSES)[number] | undefined {
  if (deferredProof(criterion) !== null) return undefined;
  return HANDS_CAUSES.find(
    (c) => c.pattern.test(criterion) && !(c.laneCanTime === true && isTiming(criterion)),
  );
}

/**
 * What the builder is asked to do to prove `criterion`, or null when a session can prove it. The words say what to
 * do and what to look for, so the card needs nothing more.
 */
export function proofNeedsHands(criterion: string): string | null {
  const cause = handsCause(criterion);
  return cause === undefined ? null : `${cause.todo}, then check that: ${criterion}`;
}

/**
 * One step of a quick test of `criterion` for the builder: where to try it, then what should hold, in the
 * criterion's own words. Null when a session can prove the criterion itself.
 */
export function tryItStep(criterion: string): string | null {
  const cause = handsCause(criterion);
  return cause === undefined ? null : `${cause.where}: ${criterion}`;
}
