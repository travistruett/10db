import {
  FolderAsker,
  FolderOutcome,
  type FolderDto,
  type FolderHolderDto,
  type ProjectId,
} from '@10db/contracts';
import { exclusion, holderWords } from './exclusion';

/**
 * Who holds a project's checkout, as the session bar and the composer read it: each holder with the words
 * that name it and whether a chat's turn is kept out.
 */
export function folderView(
  projectId: ProjectId,
  branch: string | null,
  holders: readonly FolderHolderDto[],
): FolderDto {
  return {
    projectId,
    branch,
    holders: holders.map((holder) => ({
      ...holder,
      words: holderWords(holder),
      keepsChatOut: exclusion(holder.kind, FolderAsker.ChatTurn) !== FolderOutcome.Shares,
    })),
  };
}
