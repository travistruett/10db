import { CriterionPhase, CriterionVerifier, type CriterionMark } from '@10db/contracts';

const WHO: Readonly<Record<CriterionVerifier, string>> = {
  [CriterionVerifier.Judge]: "10db's judge",
  [CriterionVerifier.Agent]: 'An agent',
  [CriterionVerifier.PullRequestChecks]: 'Pull request checks',
  [CriterionVerifier.TenDbMeasures]: '10db measures',
  [CriterionVerifier.Builder]: 'You',
  [CriterionVerifier.Nobody]: 'Nobody',
};

const WHEN: Readonly<Record<CriterionPhase, string>> = {
  [CriterionPhase.Run]: 'during the run',
  [CriterionPhase.Landing]: 'at landing',
  [CriterionPhase.AfterLanding]: 'after it lands',
};

/** Who checks a criterion and when, in the words the drawer shows: "You · after it lands". */
export function criterionMarkLabel(mark: Pick<CriterionMark, 'verifier' | 'phase'>): string {
  const when =
    mark.verifier === CriterionVerifier.Nobody ? 'recorded as unproven' : WHEN[mark.phase];
  return `${WHO[mark.verifier]} · ${when}`;
}
