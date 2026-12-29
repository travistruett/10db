import { ChatGitStep, type ChatId, type ChatWorkStateDto } from '@10db/contracts';
import { Button, Tooltip } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { useChatChanges } from '../../daemon/chat-changes-queries';
import { useCommitChat, useMergeChat, useOpenPullRequestChat } from '../../daemon/chat-git-queries';
import { ControlSize } from '../../shell/control-size';
import { useFrameSlots } from '../../shell/frame-slots';
import { CommitModal } from './commit-modal';
import { commitFiles } from './commit-paths';

export interface GitStepButtonProps {
  readonly chatId: ChatId;
  readonly state: ChatWorkStateDto;
  /** The session's title, which starts the commit message. */
  readonly title: string;
  /** The session's own turn is running: a step then waits for it to end. */
  readonly turnRunning: boolean;
  /** Sends the session a message as the builder: a conflict is its to resolve. */
  readonly onAsk: (text: string) => Promise<void>;
  /** A step failed (why), or one starts (null) and clears what the last one said; the screen shows it. */
  readonly onError: (message: string | null) => void;
}

/** The longest reason the button wears itself; a longer one is its tooltip, under the step's own name. */
const REASON_CHARS = 24;

const TURN_WAIT = 'Waits for the turn to end';

/**
 * The strip's next git step (sessions spec §4.6): one button, whichever step the daemon says is next.
 * Commit asks for a message and files; the rest run at once. While this session's own turn runs a step
 * waits for it, and says so.
 */
export function GitStepButton({
  chatId,
  state,
  title,
  turnRunning,
  onAsk,
  onError,
}: GitStepButtonProps): ReactNode {
  const [committing, setCommitting] = useState(false);
  const [asking, setAsking] = useState(false);
  const commit = useCommitChat();
  const openPullRequest = useOpenPullRequestChat();
  const merge = useMergeChat();
  const changes = useChatChanges(chatId, committing);
  const { listFirst } = useFrameSlots();
  const step = state.next;
  // The form stays while it is being filled even if the daemon's next step moves on under it.
  if (step === null && !committing) return null;

  const pending = commit.isPending || openPullRequest.isPending || merge.isPending || asking;
  const fail = (error: Error): void => {
    onError(error.message);
  };
  const base = state.baseBranch ?? 'the base branch';

  const waitsForTurn = pending && turnRunning;
  const label = (() => {
    if (waitsForTurn) return TURN_WAIT;
    switch (step) {
      case null:
        return '';
      case ChatGitStep.Commit:
        return 'Commit';
      case ChatGitStep.OpenPullRequest:
        // With a pull request already open the step only pushes the new commits to it.
        return state.pullRequest === null ? 'Open Pull Request' : 'Push';
      case ChatGitStep.UpdateBranch:
        return 'Resolve Conflicts';
      case ChatGitStep.Merge:
        return 'Merge';
      case ChatGitStep.MergeLocal:
        return `Merge into ${base}`;
    }
  })();
  // The conflict is the session's to resolve, so it can't be asked while it works on something else.
  const reason =
    state.refusal ?? (step === ChatGitStep.UpdateBranch && turnRunning ? TURN_WAIT : null);
  const worn = state.refusal !== null && state.refusal.length <= REASON_CHARS && !pending;
  const shown = worn ? state.refusal : label;
  const off = reason !== null || pending;

  const run = (): void => {
    onError(null);
    switch (step) {
      case null:
        return;
      case ChatGitStep.Commit:
        setCommitting(true);
        return;
      case ChatGitStep.OpenPullRequest:
        openPullRequest.mutate(chatId, { onError: fail });
        return;
      case ChatGitStep.UpdateBranch:
        setAsking(true);
        void onAsk(
          `Merge ${base} into this branch, resolve the conflicts, then commit and push it.`,
        ).finally(() => {
          setAsking(false);
        });
        return;
      case ChatGitStep.Merge:
      case ChatGitStep.MergeLocal:
        merge.mutate(chatId, { onError: fail });
        return;
    }
  };

  const changed = changes.data?.files.map((file) => file.path) ?? [];
  const { files, checked } = commitFiles(changed, state.touched);
  return (
    <>
      {step === null ? null : (
        <Tooltip
          label={reason}
          disabled={reason === null || pending}
          openDelay={300}
          multiline
          maw={280}
          events={{ hover: true, focus: true, touch: true }}
        >
          <Button
            // The line's one filled control, no taller than its text needs; a finger gets a little more.
            size={listFirst ? ControlSize.Toolbar : 'compact-xs'}
            style={{ flex: 'none' }}
            // Not `disabled`: the tooltip must still open to say why.
            aria-disabled={off}
            data-disabled={off}
            loading={pending && !turnRunning}
            onClick={() => {
              if (!off) run();
            }}
          >
            {shown}
          </Button>
        </Tooltip>
      )}
      {step === ChatGitStep.Commit || committing ? (
        <CommitModal
          key={committing ? 'open' : 'closed'}
          opened={committing}
          onClose={() => {
            setCommitting(false);
            commit.reset();
          }}
          defaultMessage={title}
          files={files}
          checked={checked}
          loading={changes.isPending}
          pending={commit.isPending}
          waitsForTurn={commit.isPending && turnRunning}
          error={commit.error?.message ?? null}
          onCommit={(message, paths) => {
            commit.mutate(
              { chatId, message, paths: [...paths] },
              {
                onSuccess: () => {
                  setCommitting(false);
                },
              },
            );
          }}
        />
      ) : null}
    </>
  );
}
