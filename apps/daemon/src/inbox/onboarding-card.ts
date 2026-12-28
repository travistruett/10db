import {
  cutWhole,
  cardType,
  CardType,
  BuilderOwns,
  CARD_NO_PUSH,
  CARD_OPENS,
  isBuilderCard,
  OnboardingState,
  OnboardingStep,
  Urgency,
  type OnboardingRunDto,
  type ProjectId,
} from '@10db/contracts';
import { findOpenByFoldKey, type Json } from '@10db/db';
import type { StateStore } from '../events';
import type { FlagInput, InboxService } from './service';
import { CardTier, decidedByBuilder, decidedByRule } from './card-tier';
import { fitSentence, fitTitle, nameIn } from './card-words';

const MAX_SENTENCE_CHARS = 600;

function foldKey(projectId: ProjectId): string {
  return `onboarding:${projectId}`;
}

/** What each step is called in "App setup failed for <project>: <step>". */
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
  return one.length > max ? `${cutWhole(one, max)}…` : one;
};

/**
 * The card for a project whose app 10db worked out, or could not: a failure is the builder's to read; a proof
 * is a status, told in Activity. A later run replaces it and it closes when the run is committed, fixed or
 * removed, so the project never has more than one. Other states (a run in flight, no app) have none.
 */
export function onboardingCardInput(
  run: OnboardingRunDto,
  projectName: string,
  options: { readonly closedPullRequest?: boolean } = {},
): FlagInput | null {
  const proved = run.state === OnboardingState.Proved;
  const failed = run.state === OnboardingState.Failed && run.failure !== null;
  if (!proved && !failed) return null;
  const detail = (label: string): Record<string, Json> => ({
    [CARD_OPENS]: { to: 'onboarding', projectId: run.projectId, label },
  });
  const closesWhen = {
    by: 'withdrawn',
    when: 'the onboarding run is committed, run again or removed (onboarding)',
  } as const;
  if (proved) {
    const closed = options.closedPullRequest === true;
    return {
      projectId: run.projectId,
      workstreamId: null,
      tier: CardTier.Status,
      urgency: Urgency.Normal,
      closesWhen,
      decision: decidedByRule(),
      title: closed
        ? "10db.json's pull request was closed"
        : fitTitle(`${nameIn(projectName)}'s app is set up`),
      body: closed
        ? `${projectName}'s 10db.json was closed without merging. The proof stands: Commit opens it again.`
        : `Proved in a copy${run.proof === null ? '' : ` at ${run.proof.sha.slice(0, 7)}`}. See the proof: a picture of the signed-in first page and what 10db worked out.`,
      detail: { ...cardType(CardType.AppProof), ...detail('See the Proof') },
      foldKey: foldKey(run.projectId),
      refresh: true,
    };
  }
  const step = run.failure?.step ?? OnboardingStep.Page;
  return {
    projectId: run.projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen,
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: fitTitle(`Setting up ${nameIn(projectName)}'s app failed`),
    body: flat(run.failure?.sentence ?? '', MAX_SENTENCE_CHARS),
    brief: {
      happened: fitSentence(
        `${nameIn(projectName)}'s app could not be started and checked in a copy, at the ${STEP_WORDS[step]} step.`,
      ),
      yours:
        "Your app's setup is yours: 10db drafted one from your repository and it did not work.",
      did: ['Read the repository.', 'Tried the draft in a throwaway copy.'],
      ifLeft: 'Pictures stay off for this project until the app is set up.',
    },
    // A failure is listed in the Inbox but pushes no notification: the builder sees it where they work.
    detail: { ...detail('See Why'), [CARD_NO_PUSH]: true },
    foldKey: foldKey(run.projectId),
    refresh: true,
  };
}

/** Raises the run's card, or nothing for a state that has none. */
export function raiseOnboardingCard(
  deps: { readonly state: StateStore; readonly inbox: InboxService },
  run: OnboardingRunDto,
  projectName: string,
  options: { readonly closedPullRequest?: boolean } = {},
): void {
  const input = onboardingCardInput(run, projectName, options);
  if (input === null) return;
  // A proof is a status: an earlier failure's ask for the same project is moot, and a status would not replace it.
  if (input.tier === CardTier.Status && input.foldKey !== undefined) {
    const earlier = findOpenByFoldKey(deps.state.db, run.projectId, input.foldKey);
    if (earlier !== undefined && isBuilderCard(earlier))
      deps.inbox.resolve(earlier.id, 'A newer run has ended');
  }
  deps.inbox.flag(input);
}

/** Closes the project's onboarding card, if one is open. */
export function clearOnboardingCard(
  deps: { readonly state: StateStore; readonly inbox: InboxService },
  projectId: ProjectId,
  resolved: string,
): void {
  for (const key of [foldKey(projectId), `${foldKey(projectId)}:file-changed`]) {
    const card = findOpenByFoldKey(deps.state.db, projectId, key);
    if (card !== undefined) deps.inbox.resolve(card.id, resolved);
  }
}

/** The status for a project with no origin whose local base holds a 10db.json that 10db did not commit. */
export function projectFileChangedCardInput(
  projectId: ProjectId,
  projectName: string,
  base: string,
): FlagInput {
  return {
    projectId,
    workstreamId: null,
    tier: CardTier.Status,
    urgency: Urgency.Normal,
    closesWhen: {
      by: 'withdrawn',
      when: 'the onboarding run is committed, run again or removed (onboarding)',
    },
    decision: decidedByRule(),
    title: "The project's 10db.json changed. Set the app up again to use it",
    body: `${projectName}'s ${base} branch holds a 10db.json that 10db did not commit. Its commands would run in your folder, so 10db keeps using the last one until you set the app up again.`,
    detail: {
      [CARD_OPENS]: { to: 'onboarding', projectId, label: 'Set Up the App' },
    },
    foldKey: `${foldKey(projectId)}:file-changed`,
    refresh: true,
  };
}
