import {
  JudgeKind,
  Provider,
  type RadarSearchStatusDto,
  type SupportedAccountKind,
} from '@10db/contracts';
import { getAccountRow, listAccounts, type DbReader } from '@10db/db';
import { accountAgentOf } from '../environment';
import { capabilitiesOf } from '../sessions';
import { searchModeOf } from './search-mode';

/** The judge a harness is read with here, where the model is null: Claude's is auto mode; another harness answers for itself. */
function assumedJudge(harness: Provider): { judge?: JudgeKind } {
  switch (harness) {
    case Provider.Claude:
      return { judge: JudgeKind.Native };
    case Provider.Codex:
      return {};
  }
}

/**
 * Each account's web for a research run, as the report header will say it. A Claude account is read at a current
 * model; Codex's live search is shown as the Web switch allows it, which is per project.
 */
export function radarSearchStatus(db: DbReader): RadarSearchStatusDto {
  return {
    accounts: listAccounts(db).map((account) => {
      const agent = accountAgentOf(getAccountRow(db, account.id));
      // A Claude account is read as running a current model, which auto mode judges; the model a run
      // launches on decides it for real.
      const capabilities = {
        ...capabilitiesOf(agent, null),
        ...assumedJudge(agent.harness),
      };
      return {
        accountId: account.id,
        label: account.label,
        mode: searchModeOf(capabilities, agent.kind satisfies SupportedAccountKind, true),
      };
    }),
  };
}
