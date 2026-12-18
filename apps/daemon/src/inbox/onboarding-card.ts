import {
  BuilderOwns,
  CARD_NO_PUSH,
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
  return one.length > max ? `${one.slice(0, max)}…` : one;
};

/**
 * The card for a project whose app 10db worked out, or could not: the proof waits for the builder's look, the
 * failure for their reading of the failing step. A later run replaces it and it closes when the run is
 * committed, fixed or removed, so the project never has more than one. Other states (a run in flight, no app)
 * have none.
 */
export function onboardingCardInput(
  run: OnboardingRunDto,
  projectName: string,
  options: { readonly closedPullRequest?: boolean } = {},
): FlagInput | null {
  const proved = run.state === OnboardingState.Proved;
  const failed = run.state === OnboardingState.Failed && run.failure !== null;
  if (!proved && !failed) return null;
  const step = run.failure?.step ?? OnboardingStep.Page;
  const closed = proved && options.closedPullRequest === true;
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
    title: closed
      ? "10db.json's pull request was closed"
      : proved
        ? `${projectName}'s app is set up`
        : `App setup failed for ${projectName}: ${STEP_WORDS[step]}`,
    body: closed
      ? `${projectName}'s 10db.json was closed without merging. The proof stands: Commit opens it again.`
      : proved
        ? `Proved in a copy${run.proof === null ? '' : ` at ${run.proof.sha.slice(0, 7)}`}. See the proof: a picture of the signed-in first page and what 10db worked out.`
        : flat(run.failure?.sentence ?? '', MAX_SENTENCE_CHARS),
    brief: {
      happened: proved
        ? `${projectName}'s app started in a copy and its first page loaded.`.slice(0, 200)
        : `${projectName}'s app could not be started and checked in a copy.`.slice(0, 200),
      yours: proved
        ? 'Whether to keep what 10db worked out is yours: it is the setup every copy of your app will use.'
        : "Your app's setup is yours: 10db drafted one from your repository and it did not work.",
      did: proved
        ? [
            'Read the repository.',
            'Started the app in a throwaway copy and took a picture.',
            'Tore the copy down.',
          ]
        : ['Read the repository.', 'Tried the draft in a throwaway copy.'],
      ifLeft: proved
        ? 'Nothing changes; pictures use the draft once a pass needs them.'
        : 'Pictures stay off for this project until the app is set up.',
    },
    detail: {
      [CARD_OPENS]: {
        to: 'onboarding',
        projectId: run.projectId,
        label: proved ? 'See the Proof' : 'See Why',
      },
      // A failure is listed in the Inbox but pushes no notification: the builder sees it where they work.
      ...(proved ? {} : { [CARD_NO_PUSH]: true }),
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
  options: { readonly closedPullRequest?: boolean } = {},
): void {
  const input = onboardingCardInput(run, projectName, options);
  if (input !== null) deps.inbox.flag(input);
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

/** The card for a project with no origin whose local base holds a 10db.json that 10db did not commit. */
export function projectFileChangedCardInput(
  projectId: ProjectId,
  projectName: string,
  base: string,
): FlagInput {
  return {
    projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: {
      by: 'withdrawn',
      when: 'the onboarding run is committed, run again or removed (onboarding)',
    },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: `10db.json changed on ${base}: Set Up Again to use it`,
    body: `${projectName}'s ${base} branch holds a 10db.json that 10db did not commit. Its commands would run in your folder, so 10db keeps using the last one until you set the app up again.`,
    brief: {
      happened: `${projectName}'s ${base} branch has a 10db.json that 10db did not commit.`.slice(
        0,
        200,
      ),
      yours: 'Whether the commands that file names may run in your folder is yours.',
      did: ['Kept the last 10db.json it used.'],
      ifLeft: 'Nothing changes; the last 10db.json stays in use.',
    },
    detail: {
      [CARD_OPENS]: { to: 'onboarding', projectId, label: 'Set Up the App' },
    },
    foldKey: `${foldKey(projectId)}:file-changed`,
    refresh: true,
  };
}
