import {
  LinearEventKind,
  LinearPostState,
  LinearWithheldPattern,
  type LinearPostDto,
  type TaskId,
} from '@10db/contracts';
import { Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { useState } from 'react';
import {
  useLinkTaskToLinear,
  useTaskLinearPosts,
  useUnlinkTaskFromLinear,
} from '../../daemon/linear-queries';
import { absoluteTime, dayWords, useNow } from '../../shell/relative';
import { shortAgo } from '../factory/short-ago';
import { ExternalLink } from './pull-request-link';

const EVENT_WORDS: Readonly<Record<LinearEventKind, string>> = {
  [LinearEventKind.RunStarted]: 'Run started',
  [LinearEventKind.Waiting]: 'Waiting on you',
  [LinearEventKind.Verdict]: 'Review verdict',
  [LinearEventKind.Ended]: 'Run ended',
  [LinearEventKind.PrOpened]: 'Pull request opened',
  [LinearEventKind.PrMerged]: 'Pull request merged',
  [LinearEventKind.Landed]: 'Landed',
  [LinearEventKind.Reconcile]: 'Daily check',
};

/** What is worth saying about how an update went: one that was posted says nothing, since that is what they do. */
function outcomeOf(
  post: LinearPostDto,
): { readonly text: string; readonly color: 'dimmed' | 'orange' | 'red' } | null {
  switch (post.state) {
    case LinearPostState.Recorded:
      return null;
    case LinearPostState.Pending:
      return { text: 'Not posted yet', color: 'dimmed' };
    case LinearPostState.Failed:
      return { text: `Not posted: ${post.lastError ?? 'it failed'}`, color: 'red' };
    case LinearPostState.Withheld:
      if (post.withheldPattern === LinearWithheldPattern.NothingToReport)
        return { text: 'Nothing to report', color: 'dimmed' };
      if (post.withheldPattern === LinearWithheldPattern.CheckNotRun)
        return { text: 'Did not run', color: 'dimmed' };
      return { text: `Held back: ${post.withheldPattern ?? 'not safe to post'}`, color: 'orange' };
  }
}

/** The status 10db last moved the issue to; null when it never moved it. The posts are newest first. */
export function lastStatusSet(posts: readonly LinearPostDto[]): string | null {
  return posts.find((post) => post.statusSet !== null)?.statusSet ?? null;
}

/** One update, on a line like Activity's: what happened, what it did to the issue, and when. */
function PostRow({
  post,
  issueUrl,
  attempts,
  now,
}: {
  readonly post: LinearPostDto;
  readonly issueUrl: string;
  /** The task was tried more than once, so a line says which try it is about. */
  readonly attempts: boolean;
  readonly now: number;
}) {
  const at = post.recordedAt ?? post.createdAt;
  const words = EVENT_WORDS[post.event];
  const outcome = outcomeOf(post);
  return (
    <Group
      component="li"
      gap="sm"
      wrap="nowrap"
      align="baseline"
      justify="space-between"
      aria-label={words}
      data-state={post.state}
    >
      <Text size="sm" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {attempts ? `${words}, attempt ${String(post.attempt)}` : words}
        {post.statusSet === null ? null : (
          <Text span inherit c="dimmed">{`, moved to ${post.statusSet}`}</Text>
        )}
        {outcome === null ? null : (
          <Text span size="xs" c={outcome.color} ml={8}>
            {outcome.text}
          </Text>
        )}
      </Text>
      <Group gap={10} wrap="nowrap" align="baseline" style={{ flex: 'none' }}>
        {post.commentIds.map((id) => (
          <ExternalLink
            key={id}
            url={`${issueUrl}#comment-${id.slice(0, 8)}`}
            label="Comment"
            size="xs"
          />
        ))}
        <Text
          size="xs"
          c="dimmed"
          ta="right"
          miw={52}
          component="time"
          dateTime={at}
          title={absoluteTime(at)}
        >
          {shortAgo(at, now)}
        </Text>
      </Group>
    </Group>
  );
}

/**
 * The daily check in one sentence, from the last one that ended. It writes nothing on the issue, so a line for
 * each would bury the updates that did; one that moved the issue is an update of its own.
 */
function checkedLine(checks: readonly LinearPostDto[], now: number): string | null {
  const last = checks.find((post) => post.state !== LinearPostState.Pending);
  if (last === undefined) return null;
  const day = dayWords(last.recordedAt ?? last.createdAt, now);
  return last.state === LinearPostState.Recorded
    ? `10db checks the issue’s status every day. Last checked ${day}.`
    : `The daily check of the issue’s status didn’t run ${day}. The next one looks again.`;
}

/**
 * A task with no Linear issue in a project that works from Linear: 10db can look for the issue again, or link the
 * one the builder names. A task left unlinked just keeps no Linear updates.
 */
function LinkIssue({ taskId }: { readonly taskId: TaskId }) {
  const [named, setNamed] = useState('');
  const link = useLinkTaskToLinear(taskId);
  const result = link.data;
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        This task isn't linked to a Linear issue, so nothing about it is reported there.
      </Text>
      <Group gap={8} align="flex-end">
        <TextInput
          label="Linear Issue"
          placeholder="AMP-56 or its Linear URL"
          value={named}
          onChange={(event) => {
            setNamed(event.currentTarget.value);
          }}
          disabled={link.isPending}
          style={{ flex: 1 }}
        />
        <Button
          disabled={named.trim() === ''}
          loading={link.isPending && link.variables !== null}
          onClick={() => {
            link.mutate(named.trim());
          }}
        >
          Link
        </Button>
        <Button
          variant="default"
          disabled={link.isPending && link.variables !== null}
          loading={link.isPending && link.variables === null}
          onClick={() => {
            link.mutate(null);
          }}
        >
          Find Issue
        </Button>
      </Group>
      {link.isError ? (
        <Text size="sm" c="red">
          Couldn't link the task: {link.error.message}
        </Text>
      ) : result?.kind === 'none' ? (
        <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
          Not linked: {result.reason}
        </Text>
      ) : null}
    </Stack>
  );
}

/**
 * What the reporter owes a task's Linear issue and has posted to it, newest first. A follow-up shows its source's
 * issue and only the updates made for the follow-up itself; a task's own link can be taken off.
 */
export function LinearTab({ taskId }: { readonly taskId: TaskId }) {
  const now = useNow();
  const query = useTaskLinearPosts(taskId);
  const unlink = useUnlinkTaskFromLinear(taskId);
  if (query.isPending) return null;
  if (query.isError)
    return (
      <Text size="sm" c="red">
        Couldn't read the Linear updates: {query.error.message}
      </Text>
    );
  const { link, followUpOf, posts, linkable } = query.data;
  if (link === null) return linkable === true ? <LinkIssue taskId={taskId} /> : null;
  const isCheck = (post: LinearPostDto): boolean =>
    post.event === LinearEventKind.Reconcile && post.statusSet === null;
  const updates = posts.filter((post) => !isCheck(post));
  const checked = checkedLine(posts.filter(isCheck), now);
  const attempts = posts.some((post) => post.attempt > 1);
  return (
    <Stack gap="sm">
      {followUpOf === null ? null : (
        <Text size="sm" c="dimmed">
          Follow-up of {followUpOf.title}; it reports to this issue.
        </Text>
      )}
      {updates.length === 0 ? (
        <Text size="sm" c="dimmed">
          Nothing has been posted to {link.id} yet.
        </Text>
      ) : (
        <Stack component="ul" gap={8} p={0} m={0} aria-label="Linear updates">
          {updates.map((post) => (
            <PostRow key={post.id} post={post} issueUrl={link.url} attempts={attempts} now={now} />
          ))}
        </Stack>
      )}
      {checked === null ? null : (
        <Text size="xs" c="dimmed">
          {checked}
        </Text>
      )}
      <Group gap="xs">
        <ExternalLink url={link.url} label="Open in Linear" asButton />
        {followUpOf === null ? (
          <Button
            size="sm"
            variant="subtle"
            color="gray"
            loading={unlink.isPending}
            onClick={() => {
              unlink.mutate();
            }}
          >
            Unlink
          </Button>
        ) : null}
      </Group>
      {unlink.isError ? (
        <Text size="sm" c="red">
          Couldn't unlink the task: {unlink.error.message}
        </Text>
      ) : null}
    </Stack>
  );
}
