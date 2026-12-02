import {
  harnessOf,
  type AccountDto,
  type ProjectViewDto,
  type ResearchProjects,
} from '@10db/contracts';
import { useAccounts } from '../../daemon/account-queries';

/**
 * What the draft's assistant is called: the harness of the account its conversation runs on. The daemon starts
 * that conversation as a Plan chat in the topic's first project, so the project's account decides it; the topic's
 * own account is for its runs. Null until the accounts are known, so the button never names the wrong one.
 */
export function useAssistantName(
  topicProjects: ResearchProjects,
  projects: readonly ProjectViewDto[],
): string | null {
  const accounts: readonly AccountDto[] | undefined = useAccounts().data;
  const firstId = 'all' in topicProjects ? projects[0]?.id : topicProjects.ids[0];
  const accountId = projects.find((p) => p.id === firstId)?.accountId;
  const account = accounts?.find((a) => a.id === accountId);
  if (account === undefined) return null;
  const harness = harnessOf(account);
  if (harness === null) return null;
  return harness === 'codex' ? 'Codex' : 'Claude';
}
