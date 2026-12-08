import {
  projectHarness,
  type HARNESS_LABEL,
  type AccountDto,
  type ProjectId,
  type ProjectViewDto,
  type ResearchProjects,
} from '@10db/contracts';
import { useAccounts } from '../../daemon/account-queries';

/** What the assistant is called in a draft, per harness: its short name, not the harness's own label. */
const ASSISTANT_NAME: Readonly<Record<keyof typeof HARNESS_LABEL, string>> = {
  claude: 'Claude',
  codex: 'Codex',
};

/**
 * What the draft's assistant is called: the harness the project runs on that account, "Claude" or "Codex".
 * The daemon starts that conversation as a Plan chat in one project, so that project's account decides it (the
 * topic's own account is for its runs). Null while the accounts are unknown, so nothing names the wrong one.
 */
export function useAssistantName(
  projectId: ProjectId | undefined,
  projects: readonly ProjectViewDto[],
): string | null {
  const accounts: readonly AccountDto[] | undefined = useAccounts().data;
  const project = projects.find((p) => p.id === projectId);
  const account = accounts?.find((a) => a.id === project?.accountId);
  if (project === undefined || account === undefined) return null;
  const harness = projectHarness(project, account);
  if (harness === null) return null;
  return ASSISTANT_NAME[harness];
}

/** The project a draft's conversation starts in: its first project, or the first of all for an All-projects topic. */
export function conversationProject(
  topicProjects: ResearchProjects,
  projects: readonly ProjectViewDto[],
): ProjectId | undefined {
  return 'all' in topicProjects ? projects[0]?.id : topicProjects.ids[0];
}
