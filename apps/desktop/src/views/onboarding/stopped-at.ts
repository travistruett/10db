import { OnboardingStep } from '@10db/contracts';

/** Where a failed setup stopped, in a few words: the checklist holds the full account. */
export function stoppedAt(step: OnboardingStep | null): string {
  switch (step) {
    case null:
      return 'Setup stopped.';
    case OnboardingStep.Read:
      return "Setup couldn't read the project.";
    case OnboardingStep.Copy:
      return "Setup couldn't make a copy of the project.";
    case OnboardingStep.Setup:
      return "The app's setup command failed.";
    case OnboardingStep.Start:
      return "The app didn't start in a copy.";
    case OnboardingStep.SignIn:
      return "Setup couldn't sign in to the app.";
    case OnboardingStep.Page:
      return "The app's first page didn't load.";
    case OnboardingStep.CleanUp:
      return "Setup couldn't clean up its copy.";
  }
}
