import { LinearEventKind, LinearPostState, type LinearPostDto, type TaskId } from '@10db/contracts';
import { Badge, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { useState } from 'react';
import {
  useLinkTaskToLinear,
  useTaskLinearPosts,
  useUnlinkTaskFromLinear,
} from '../../daemon/linear-queries';
import { absoluteTime, fromNow, useNow } from '../../shell/relative';
import { ExternalLink } from './pull-request-link';

const EVENT_LABELS: Readonly<Record<LinearEventKind, string>> = {
  [LinearEventKind.RunStarted]: 'Run Started',
  [LinearEventKind.Waiting]: 'Waiting on You',
  [LinearEventKind.Verdict]: 'Verdict',
  [LinearEventKind.Ended]: 'Run Ended',
  [LinearEventKind.PrOpened]: 'Pull Request Opened',
  [LinearEventKind.PrMerged]: 'Pull Request Merged',
  [LinearEventKind.Landed]: 'Landed',
  [LinearEventKind.Reconcile]: 'Daily Check',
};

const STATE_LABELS: Readonly<Record<LinearPostState, string>> = {
  [LinearPostState.Pending]: 'Waiting',
  [LinearPostState.Recorded]: 'Recorded',
  [LinearPostState.Withheld]: 'Withheld',
  [LinearPostState.Failed]: 'Failed',
};

const STATE_COLORS: Readonly<Record<LinearPostState, string>> = {
  [LinearPostState.Pending]: 'gray',
  [LinearPostState.Recorded]: 'green',
  [LinearPostState.Withheld]: 'orange',
  [LinearPostState.Failed]: 'red',
};

function PostRow({
  post,
  issueUrl,
  now,
}: {
  readonly post: LinearPostDto;
  readonly issueUrl: string;
  readonly now: number;
}) {
  const at = post.recordedAt ?? post.createdAt;
  return (
    <Stack gap={2} role="listitem" aria-label={EVENT_LABELS[post.event]}>
      <Group gap={8} wrap="nowrap">
        <Text size="sm" fw={500}>
          {EVENT_LABELS[post.event]}
        </Text>
        <Text size="xs" c="dimmed">
          Attempt {post.attempt}
        </Text>
        <Badge size="xs" variant="light" color={STATE_COLORS[post.state]}>
          {STATE_LABELS[post.state]}
        </Badge>
        <Text size="xs" c="dimmed" component="time" dateTime={at} title={absoluteTime(at)}>
          {/* Every time here is past: one stamped after the clock's last tick reads as just now. */}
          {fromNow(at, Math.max(now, Date.parse(at)))}
        </Text>
      </Group>
      {post.commentIds.map((id) => (
        <ExternalLink
          key={id}
          url={`${issueUrl}#comment-${id.slice(0, 8)}`}
          label="Comment"
          size="xs"
        />
      ))}
      {post.statusSet === null ? null : (
        <Text size="xs" c="dimmed">
          Status set to {post.statusSet}
        </Text>
      )}
      {post.withheldPattern === null ? null : (
        <Text size="xs" c="dimmed">
          Withheld: {post.withheldPattern}
        </Text>
      )}
      {post.lastError === null || post.state === LinearPostState.Recorded ? null : (
        <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
          {post.lastError}
        </Text>
      )}
    </Stack>
  );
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
  return (
    <Stack gap="sm">
      <Group gap={8}>
        <ExternalLink url={link.url} label={link.id} size="sm" />
        {followUpOf === null ? (
          <Button
            size="compact-xs"
            variant="subtle"
            color="gray"
            loading={unlink.isPending}
            onClick={() => {
              unlink.mutate();
            }}
          >
            Unlink
          </Button>
        ) : (
          <Text size="xs" c="dimmed">
            Follow-up of {followUpOf.title}; it reports to this issue.
          </Text>
        )}
      </Group>
      {unlink.isError ? (
        <Text size="sm" c="red">
          Couldn't unlink the task: {unlink.error.message}
        </Text>
      ) : null}
      {posts.length === 0 ? (
        <Text size="sm" c="dimmed">
          Nothing has been reported to {link.id} yet.
        </Text>
      ) : (
        <Stack gap="sm" role="list" aria-label="Linear updates">
          {posts.map((post) => (
            <PostRow key={post.id} post={post} issueUrl={link.url} now={now} />
          ))}
        </Stack>
      )}
    </Stack>
  );
}
