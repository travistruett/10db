import { deferredProof, isTiming } from '@10db/contracts';

/**
 * The causes that make a criterion one to try rather than read off the change (`what-reaches-the-builder` spec §1,
 * row 6). Reading the diff proves none of them, so none sends a task back. Some only the builder can try, whatever
 * an agent says (`needs`): a device, the host outside the sandbox, their own account, this Mac under load, a live or
 * paid run, a published release. The rest (by hand, a sign-in, a browser) an agent tries first, and the builder gets
 * only what no agent says it checked (`agentCheckOf`). A closed table: a criterion that matches none is one an agent
 * can prove by running, reading or recording something in its own lane.
 */
const HANDS_CAUSES: readonly {
  readonly pattern: RegExp;
  readonly todo: string;
  /** Where the builder tries it, as the first words of a step of a quick test. */
  readonly where: string;
  /** What only the builder has, as a sentence; left out where an agent tries first. */
  readonly needs?: string;
  /** A timing criterion under this cause is one a lane can take itself, so it is not the builder's to try. */
  readonly laneCanTime?: true;
}[] = [
  {
    pattern:
      /\b(?:real|physical|actual)\s+(?:device|iphone|ipad|phone)\b|\bon\s+(?:a|an|the|your)\s+(?:iphone|ipad|android|phone|device)\b|\btestflight\b/i,
    todo: 'Try it on your device',
    where: 'On your device',
    needs: 'Needs a real device.',
  },
  {
    pattern:
      /\bon\s+(?:the|your)\s+(?:host|mac|machine)\b|\bhost\s+(?:command|machine|app)\b|\boutside\s+the\s+sandbox\b/i,
    todo: 'Run it on your Mac, outside the sandbox',
    where: 'On your Mac, outside the sandbox',
    needs: 'Needs your Mac, outside the sandbox agents work in.',
  },
  {
    pattern: /\b(?:real|live|(?:my|your)\s+own)\s+(?:credentials?|account)\b|\b2fa\b/i,
    todo: 'Sign in yourself and try it',
    where: 'Signed in as yourself',
    needs: 'Needs your own account.',
  },
  {
    pattern:
      /\b(?:signed|logged)[\s-]in\s+(?:as|to|with)\b|\bsign(?:ing)?[\s-]in\s+(?:to|with|as)\b|\blog(?:ging)?[\s-]in\s+(?:to|with|as)\b/i,
    todo: 'Sign in yourself and try it',
    where: 'Signed in as yourself',
  },
  {
    pattern: /\blive\s+(?:run|deploy(?:ment)?)\b/i,
    todo: 'Try it in the live app',
    where: 'In the live app',
    needs: 'Needs the live app.',
    // A run's time is read off the clock in the lane; only seeing it live needs the builder.
    laneCanTime: true,
  },
  {
    pattern: /\bby\s+hand\b|\bmanual(?:ly)?\s+(?:check|try|test|verif)/i,
    todo: 'Try it by hand',
    where: 'By hand',
  },
  {
    // A lane's browser is one engine at most; the builder's own browsers are the other engines.
    pattern:
      /\b(?:in|on|with)\s+(?:both\s+|all\s+of\s+)?(?:chromium|webkit|safari|firefox)\b|\b(?:chromium|webkit|safari|firefox)\s+(?:and|&)\s+(?:chromium|webkit|safari|firefox)\b/i,
    todo: 'Open it in each browser',
    where: 'In each browser named',
  },
  {
    // Load on the builder's own Mac is not something a lane's sandbox can recreate.
    pattern: /\b(?:this|the\s+builder's)\s+mac\b|\b\d+\s+lanes?\s+(?:busy|running|active)\b/i,
    todo: 'Try it on this Mac under that load',
    where: 'On this Mac, under load',
    needs: 'Needs this Mac under real load.',
  },
  {
    pattern:
      /\ba\s+live\s+(?:session|case)\b|\blive\s+(?:codex|claude)\s+(?:case|run|session)\b|\b(?:codex|claude)\s+live\s+(?:case|run)\b|\blive\s+case\b|\b(?:paid|live)\s+evals?\b|\bpaid\s+(?:runs?|calls?)\b/i,
    todo: 'Run it live yourself',
    where: 'In a live run',
    needs: 'A live or paid run is yours to start.',
  },
  {
    pattern: /\b(?:published|shipped)\s+release\b|\brelease\s+(?:has\s+been\s+)?published\b/i,
    todo: 'Check the published release',
    where: 'On the published release',
    needs: 'Needs the published release.',
  },
];

/** The causes `criterion` matches, in the table's order; none when a session can prove it from the change. */
function handsCauses(criterion: string): readonly (typeof HANDS_CAUSES)[number][] {
  if (deferredProof(criterion) !== null) return [];
  return HANDS_CAUSES.filter(
    (c) => c.pattern.test(criterion) && !(c.laneCanTime === true && isTiming(criterion)),
  );
}

/**
 * What the builder is asked to do to prove `criterion`, or null when a session can prove it. The words say what to
 * do and what to look for, so the card needs nothing more.
 */
export function proofNeedsHands(criterion: string): string | null {
  const [cause] = handsCauses(criterion);
  return cause === undefined ? null : `${cause.todo}, then check that: ${criterion}`;
}

/**
 * One step of a quick test of `criterion` for the builder: where to try it, then what should hold, in the
 * criterion's own words. Null when a session can prove the criterion itself.
 */
export function tryItStep(criterion: string): string | null {
  const [cause] = handsCauses(criterion);
  return cause === undefined ? null : `${cause.where}: ${criterion}`;
}

/** What only the builder has that `criterion` needs, as a sentence; null when an agent can try it first. */
export function onlyBuilderBecause(criterion: string): string | null {
  return handsCauses(criterion).find((c) => c.needs !== undefined)?.needs ?? null;
}
