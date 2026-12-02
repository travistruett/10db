import {
  harnessOf,
  type AccountDto,
  type ProjectId,
  type ProjectViewDto,
  type ResearchProjects,
} from '@10db/contracts';
import { useAccounts } from '../../daemon/account-queries';

/**
 * What the draft's assistant is called: the harness of the account its conversation runs on, "Claude" or "Codex".
 * The daemon starts that conversation as a Plan chat in one project, so that project's account decides it (the
 * topic's own account is for its runs). Null while the accounts are unknown, so nothing names the wrong one.
 */
export function useAssistantName(
  projectId: ProjectId | undefined,
  projects: readonly ProjectViewDto[],
): string | null {
  const accounts: readonly AccountDto[] | undefined = useAccounts().data;
  const accountId = projects.find((p) => p.id === projectId)?.accountId;
  const account = accounts?.find((a) => a.id === accountId);
  if (account === undefined) return null;
  const harness = harnessOf(account);
  if (harness === null) return null;
  return harness === 'codex' ? 'Codex' : 'Claude';
}

/** The project a draft's conversation starts in: its first project, or the first of all for an All-projects topic. */
export function conversationProject(
  topicProjects: ResearchProjects,
  projects: readonly ProjectViewDto[],
): ProjectId | undefined {
  return 'all' in topicProjects ? projects[0]?.id : topicProjects.ids[0];
}
