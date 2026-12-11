import type { Logger } from '../log';
import { describeQuestion, readDescription, type DescribePage } from '../pass';
import { prepareProjectQuestion, type ProjectQuestionDeps } from './project-question';

/** How long the model has: the sign-off waits for it, holding the project's delivery key. */
const DESCRIBE_TIMEOUT_MS = 45_000;

/**
 * Describes a signed-off page with a model of the project's own account (`prepareProjectQuestion`).
 * Every failure answers null, so a sign-off lands without a description; it never rejects.
 */
export function createPageDescriber(deps: ProjectQuestionDeps, logger: Logger): DescribePage {
  return async (projectId, change) => {
    try {
      const question = prepareProjectQuestion(deps, projectId);
      if (question.kind === 'declined') {
        logger.info({ projectId, reason: question.reason }, 'signed-off page not described');
        return null;
      }
      return readDescription(
        await question.ask(describeQuestion(change), { timeoutMs: DESCRIBE_TIMEOUT_MS }),
      );
    } catch (error) {
      logger.warn({ projectId, err: error }, 'signed-off page not described');
      return null;
    }
  };
}
