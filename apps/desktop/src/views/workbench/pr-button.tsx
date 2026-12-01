import {
  PassNoticeKind,
  PassPullRequestGate,
  PassState,
  type PassPullRequestPreviewDto,
  type PassViewDto,
} from '@10db/contracts';
import {
  ActionIcon,
  Badge,
  Button,
  Group,
  Loader,
  Menu,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import { useState } from 'react';
import { useOpenPullRequest, usePullRequestPreview } from '../../daemon/pass-close-queries';
import { ExternalLink } from '../board/pull-request-link';
import { FormModal } from '../../shell/form-modal';
import { elapsedWords } from './copy-state';
import { MenuAction } from './menu-action';
import { notePrRequest, PrPhase, prState, usePrRequest } from './pass-pr-state';

// Workbench spec §5.1, §8.3, W6: Open PR pushes the pass's committed pages, has them reviewed and opens
// the pull request, ready for review, with Open as Draft in its menu. Once it exists, each page committed
// is pushed to it by the daemon, and the control is the pull request itself, its state and a menu
// holding Mark Ready for Review (a draft) and Push Now (a push that failed). Pushing is easy to undo, so
// it asks nothing first, except when the branch carries commits from before the pass, which the pull
// request would list too.

/** The branch a pass lands on at its close, where it has no pull request to merge; else null. */
export function useMergeTo(view: PassViewDto): string | null {
  const lands = usePullRequestPreview(view).data?.lands;
  return lands === 'close' ? view.pass.returnBranch : null;
}

/** Where the gate runs, in words. */
function gateLine(gate: PassPullRequestGate): string {
  switch (gate) {
    case PassPullRequestGate.Scratch:
      return 'The gate runs on the pushed commit in a separate copy, so you can keep working.';
    case PassPullRequestGate.CopyAtClose:
      return "The gate runs in the pass's copy when you merge.";
    case PassPullRequestGate.None:
      return 'No gate runs for it.';
  }
}

/** "build has 4 commits origin/main lacks…"; null when the pass started on nothing origin lacks. */
function aheadLine(branch: string, preview: PassPullRequestPreviewDto): string | null {
  const ahead = preview.aheadOfBase;
  if (ahead === null || ahead === 0) return null;
  const commits = ahead === 1 ? '1 commit' : `${String(ahead)} commits`;
  return `${branch} has ${commits} origin/${preview.base} lacks from before you started; the pull request lists them too.`;
}

interface ConfirmProps {
  readonly view: PassViewDto;
  readonly preview: PassPullRequestPreviewDto;
  /** Ready for review, else a draft. */
  readonly ready: boolean;
  readonly onClose: () => void;
  readonly onOpened: (url: string | null) => void;
}

function OpenPullRequestConfirm({ view, preview, ready, onClose, onOpened }: ConfirmProps) {
  const opening = useOpenPullRequest();
  const ahead = aheadLine(view.pass.returnBranch, preview);
  const label = ready ? 'Open PR' : 'Open as Draft';
  return (
    <FormModal
      opened
      onClose={onClose}
      title={label}
      size="md"
      error={opening.error?.message ?? null}
      actions={
        <>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={opening.isPending}
            onClick={() => {
              // From the promise, not mutate's own onSuccess, which is dropped if a preview read
              // after the open stops offering it and this confirm unmounts first.
              opening
                .mutateAsync({ passId: view.pass.id, ready })
                .then((opened) => {
                  onOpened(opened.url);
                  onClose();
                })
                .catch(() => {
                  // The failure is said from `opening.error`.
                });
            }}
          >
            {label}
          </Button>
        </>
      }
    >
      <Stack gap="sm">
        <Text size="sm">
          {ready
            ? `Push the committed pages and open a pull request against ${preview.base}?`
            : `Push the committed pages and open a draft pull request against ${preview.base}?`}
        </Text>
        {ahead === null ? null : <Text size="sm">{ahead}</Text>}
        <Text size="sm" c="dimmed">
          {gateLine(preview.gate)}
        </Text>
      </Stack>
    </FormModal>
  );
}

/** Why Open Pull Request is not offered, read from its preview; null while it is or is not read yet. */
export function usePullRequestRefusal(view: PassViewDto) {
  const preview = usePullRequestPreview(view);
  const shown = preview.data;
  return {
    preview,
    why: preview.error?.message ?? (shown?.offered === false ? shown.reason : null),
  };
}

/** "PR #633"; the address itself when it names no number. */
export function prName(url: string): string {
  const number = /\/pull\/(\d+)/.exec(url)?.[1];
  return number === undefined ? 'Pull Request' : `PR #${number}`;
}

/** The gate on the pushed tip, in a word or two; null before anything was pushed. */
export function gateWord(
  view: PassViewDto,
): { readonly text: string; readonly color: string } | null {
  switch (view.checks.gate.state) {
    case 'running':
      return { text: 'Checks Running', color: 'blue' };
    case 'passed':
      return { text: 'Checks Passed', color: 'green' };
    case 'failed':
      return { text: 'Checks Failed', color: 'red' };
    case 'not_run':
      return null;
  }
}

/**
 * The pass's pull request as every control reads it, and Open PR: a click is recorded for the pass
 * (`notePrRequest`), so the bar and the page's steps show the same review, opening and outcome.
 */
export function usePassPr(view: PassViewDto, now: number) {
  const { preview, why } = usePullRequestRefusal(view);
  const opening = useOpenPullRequest();
  const request = usePrRequest(view.pass.id);
  const state = prState(view, preview.data, request, now);
  const [confirming, setConfirming] = useState<{ readonly ready: boolean } | null>(null);
  const send = (ready: boolean) => {
    opening
      .mutateAsync({ passId: view.pass.id, ready })
      .then((opened) => {
        notePrRequest(view.pass.id, {
          at: Date.now(),
          reviews: opened.review === 'started',
          url: opened.url,
        });
      })
      .catch(() => {
        // The failure is said from `opening.error`.
      });
  };
  const open = (ready: boolean) => {
    const shown = preview.data;
    if (shown !== undefined && aheadLine(view.pass.returnBranch, shown) !== null)
      setConfirming({ ready });
    else send(ready);
  };
  const confirm =
    confirming !== null && preview.data?.offered === true ? (
      <OpenPullRequestConfirm
        view={view}
        preview={preview.data}
        ready={confirming.ready}
        onClose={() => {
          setConfirming(null);
        }}
        onOpened={(url) => {
          notePrRequest(view.pass.id, { at: Date.now(), reviews: false, url });
        }}
      />
    ) : null;
  // A pass that lands at its close (no GitHub remote, or local delivery) has no pull request at all.
  const lands = preview.data?.lands ?? null;
  return { state, why, lands, open, send, opening, confirm };
}

/**
 * The pass's pull request in its actions bar, the same size in every state so nothing moves: Open PR
 * (Open as Draft in its menu) once a page is committed, Reviewing… and Opening… while the daemon
 * works, Open PR Anyway after a review with findings, then the pull request itself as an outline
 * button with its draft and checks badges and a menu holding Mark Ready for Review and Push Now.
 */
export function PrControl({ view, now }: { readonly view: PassViewDto; readonly now: number }) {
  const { state, why, lands, open, send, opening, confirm } = usePassPr(view, now);
  // Merge to its branch, in the pass's menu, is how such a pass lands: no pull request control is drawn.
  if (lands === 'close' && state.phase === PrPhase.None) return null;
  const pushFailed = view.notices.some((notice) => notice.kind === PassNoticeKind.PrNotOpened);
  const offered = view.pass.state === PassState.Open;
  const gate = state.url === null ? null : gateWord(view);
  const markReady = offered && state.draft === true;
  const pushNow = offered && state.url !== null && pushFailed;
  const split = (label: string, filled: boolean) => (
    <Group gap={0} wrap="nowrap">
      <Button
        size="xs"
        variant={filled ? 'filled' : 'default'}
        loading={opening.isPending}
        style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
        onClick={() => {
          open(true);
        }}
      >
        {label}
      </Button>
      <Menu position="bottom-start" withinPortal>
        <Menu.Target>
          <ActionIcon
            variant={filled ? 'filled' : 'default'}
            size={30}
            disabled={opening.isPending}
            aria-label="More ways to open the pull request"
            style={{
              borderTopLeftRadius: 0,
              borderBottomLeftRadius: 0,
              borderLeft: filled ? '1px solid var(--mantine-color-body)' : 0,
            }}
          >
            <IconChevronDown size={14} stroke={1.5} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <MenuAction
            label="Open as Draft"
            byline="Reviewers aren't asked until you mark it ready."
            onClick={() => {
              open(false);
            }}
          />
        </Menu.Dropdown>
      </Menu>
    </Group>
  );
  const control = (() => {
    switch (state.phase) {
      case PrPhase.None:
        return (
          <Tooltip label={why ?? 'Commit a page first.'} multiline maw={280} withinPortal>
            {/* A disabled button takes no pointer: its wrapper carries the tip. */}
            <span>
              <Button size="xs" variant="default" disabled>
                Open PR
              </Button>
            </span>
          </Tooltip>
        );
      case PrPhase.Ready:
        return split('Open PR', true);
      case PrPhase.Held:
        return split('Open PR Anyway', false);
      case PrPhase.Reviewing:
      case PrPhase.Opening:
        return (
          <Button size="xs" variant="default" leftSection={<Loader size={12} />} disabled>
            {state.phase === PrPhase.Reviewing ? 'Reviewing' : 'Opening PR'}
            {state.since === null ? '' : ` · ${elapsedWords(now - state.since) ?? '1 s'}`}
          </Button>
        );
      case PrPhase.Open:
        return (
          <Group gap={6} wrap="nowrap">
            <ExternalLink
              url={state.url ?? ''}
              label={prName(state.url ?? '')}
              size="xs"
              asButton
            />
            {state.draft === true ? (
              <Badge size="sm" variant="light" color="gray">
                Draft
              </Badge>
            ) : null}
            {gate === null ? null : (
              <Badge size="sm" variant="light" color={gate.color}>
                {gate.text}
              </Badge>
            )}
            {markReady || pushNow ? (
              <Menu position="bottom-start" withinPortal>
                <Menu.Target>
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    size="sm"
                    loading={opening.isPending}
                    aria-label="Pull request actions"
                  >
                    <IconChevronDown size={14} stroke={1.5} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  {markReady ? (
                    <MenuAction
                      label="Mark Ready for Review"
                      byline="It is no longer a draft, so reviewers are asked."
                      onClick={() => {
                        send(true);
                      }}
                    />
                  ) : null}
                  {pushNow ? (
                    <MenuAction
                      label="Push Now"
                      byline="The last push did not finish: push the committed pages again."
                      onClick={() => {
                        send(false);
                      }}
                    />
                  ) : null}
                </Menu.Dropdown>
              </Menu>
            ) : null}
          </Group>
        );
    }
  })();
  return (
    <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
      {control}
      {opening.error === null ? null : (
        <Text size="xs" c="red" role="alert" lineClamp={2}>
          {opening.error.message}
        </Text>
      )}
      {confirm}
    </Group>
  );
}
