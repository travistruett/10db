import { VerifyStep, type AppVerdict } from '@10db/contracts';
import { failsSignIn } from '../app-verify';

/** Only failures shared by the whole copy block a sibling route's own picture. */
export function passVerdictBlocksEveryRoute(verdict: AppVerdict | null): verdict is AppVerdict {
  const failed = verdict?.failed;
  return (
    failed != null &&
    (failed === VerifyStep.AppStart ||
      failed === VerifyStep.AppTimeout ||
      failed === VerifyStep.AppAnswer ||
      failsSignIn(failed))
  );
}
