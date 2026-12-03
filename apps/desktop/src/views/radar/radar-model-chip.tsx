import type { AccountId, Effort, ProjectId } from '@10db/contracts';
import { ModelMenu } from '../../conversation/model-menu';
import { useChatModels } from '../../daemon/chat-queries';

/**
 * The model and effort a check or a topic's runs launch on: the Sessions chip, over what the account the run
 * resolves to offers. Nothing for a project that is not known (All projects), or until its models are.
 */
export function RadarModelChip({
  projectId,
  accountId,
  model,
  effort,
  onPick,
}: {
  readonly projectId: ProjectId | null;
  /** The account the run resolves to, whose models are listed. */
  readonly accountId: AccountId | null;
  /** The model picked; null is the account's default. */
  readonly model: string | null;
  readonly effort: Effort | null;
  readonly onPick: (model: string | null, effort: Effort | null) => void;
}) {
  const models = useChatModels(projectId, accountId);
  if (models.data === undefined) return null;
  return (
    <ModelMenu
      offered={models.data.offered}
      default={models.data.default}
      picked={model}
      effort={effort}
      busy={false}
      onPick={onPick}
    />
  );
}
