import {
  BuilderOwns,
  CARD_OPENS,
  OnboardingState,
  OnboardingStep,
  Urgency,
  type OnboardingRunDto,
  type ProjectId,
} from '@10db/contracts';
import { findOpenByFoldKey } from '@10db/db';
import type { StateStore } from '../events';
import type { FlagInput, InboxService } from './service';
import { CardTier, decidedByBuilder } from './card-tier';

const MAX_SENTENCE_CHARS = 600;

function foldKey(projectId: ProjectId): string {
  return `onboarding:${projectId}`;
}

/** What each step is called in "Couldn't work out <project>'s <step>". */
const STEP_WORDS: Readonly<Record<OnboardingStep, string>> = {
  [OnboardingStep.Read]: 'repository',
  [OnboardingStep.Copy]: 'copy',
  [OnboardingStep.Setup]: 'setup',
  [OnboardingStep.Start]: 'app start',
  [OnboardingStep.SignIn]: 'sign-in',
  [OnboardingStep.Page]: 'first page',
  [OnboardingStep.CleanUp]: 'clean-up',
};

const flat = (text: string, max: number): string => {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
};

/**
 * The card for a project whose app 10db worked out, or could not: the proof waits for the builder's look, the
 * failure for their reading of the failing step. A later run replaces it and it closes when the run is
 * committed, fixed or removed, so the project never has more than one. Other states (a run in flight, no app)
 * have none.
 */
export function onboardingCardInput(run: OnboardingRunDto, projectName: string): FlagInput | null {
  const proved = run.state === OnboardingState.Proved;
  const failed = run.state === OnboardingState.Failed && run.failure !== null;
  if (!proved && !failed) return null;
  const step = run.failure?.step ?? OnboardingStep.Page;
  return {
    projectId: run.projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: {
      by: 'withdrawn',
      when: 'the onboarding run is committed, run again or removed (onboarding)',
    },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: proved
      ? `${projectName}'s app is worked out`
      : `Couldn't work out ${projectName}'s ${STEP_WORDS[step]}`,
    body: proved
      ? `Proved in a copy${run.proof === null ? '' : ` at ${run.proof.sha.slice(0, 7)}`}. See the proof: a picture of the signed-in first page and what 10db worked out.`
      : flat(run.failure?.sentence ?? '', MAX_SENTENCE_CHARS),
    detail: {
      [CARD_OPENS]: {
        to: 'onboarding',
        projectId: run.projectId,
        label: proved ? 'See the Proof' : 'See Why',
      },
    },
    foldKey: foldKey(run.projectId),
    refresh: true,
  };
}

/** Raises the run's card, or nothing for a state that has none. */
export function raiseOnboardingCard(
  deps: { readonly state: StateStore; readonly inbox: InboxService },
  run: OnboardingRunDto,
  projectName: string,
): void {
  const input = onboardingCardInput(run, projectName);
  if (input !== null) deps.inbox.flag(input);
}

/** Closes the project's onboarding card, if one is open. */
export function clearOnboardingCard(
  deps: { readonly state: StateStore; readonly inbox: InboxService },
  projectId: ProjectId,
  resolved: string,
): void {
  const card = findOpenByFoldKey(deps.state.db, projectId, foldKey(projectId));
  if (card !== undefined) deps.inbox.resolve(card.id, resolved);
}
