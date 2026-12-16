import {
  ReviewLinkExpiry,
  ShareRefusalCode,
  type CreateReviewLinkBody,
  type ReviewLinkId,
  type ShareCheckDto,
  type TaskId,
  type ProjectId,
  type PassId,
} from '@10db/contracts';
import {
  Alert,
  Anchor,
  Autocomplete,
  Button,
  Group,
  PasswordInput,
  SegmentedControl,
  Select,
  Stack,
  Text,
} from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { DaemonRequestError } from '../../daemon/client';
import { usePeople } from '../../daemon/people';
import { useProjects } from '../../daemon/queries';
import { useCreateReviewLink } from '../../daemon/review-link-queries';
import { SandboxAlert } from '../settings/sandbox-alert';
import { SettingsSectionKey } from '../settings/sections';

/** The page the dialog is for. */
export interface ShareTarget {
  readonly passId: PassId;
  readonly taskId: TaskId;
  readonly projectId: ProjectId;
  readonly pageLabel: string;
  /** The page's own route, or null when its area names none. */
  readonly route: string | null;
}

const EXPIRY = [
  { label: '1 hour', value: ReviewLinkExpiry.Hour },
  { label: '1 day', value: ReviewLinkExpiry.Day },
  { label: '7 days', value: ReviewLinkExpiry.Week },
  { label: '30 days', value: ReviewLinkExpiry.Month },
];

const PASSWORD_MIN = 8;

/**
 * Where the one fix for a refusal is, or null when there is none. Where the dialog links the fix, it says the
 * problem in its own words (`words`, or the daemon's when null) and names the place only once, in the link.
 */
function fixOf(code: ShareRefusalCode) {
  switch (code) {
    case ShareRefusalCode.NoRouter:
      return {
        section: SettingsSectionKey.RemoteAccess,
        label: 'Open Remote Access',
        words: 'Connect this Mac to a review router first.',
      };
    case ShareRefusalCode.NoGuestCommands:
      return {
        section: SettingsSectionKey.PagesAndPictures,
        label: 'Add them in Review Builds',
        words: "10db doesn't know how to build this project for a reviewer yet.",
      };
    case ShareRefusalCode.NoLoopback:
    case ShareRefusalCode.NoSandbox:
      return {
        section: SettingsSectionKey.NetworkHosts,
        label: 'Open Sandbox settings',
        words: null,
      };
    case ShareRefusalCode.ThreeLinks:
      return { section: SettingsSectionKey.RemoteAccess, label: 'See your links', words: null };
    case ShareRefusalCode.Busy:
    case ShareRefusalCode.NotInPass:
    case ShareRefusalCode.Disk:
      return null;
  }
}

function Refusal({
  words,
  fix,
  onClose,
}: {
  readonly words: string;
  readonly fix: ReturnType<typeof fixOf>;
  readonly onClose: () => void;
}) {
  return (
    <Alert variant="light" color="yellow" icon={<IconAlertTriangle size={16} />} p="sm">
      <Stack gap={4}>
        <Text size="sm">{fix?.words ?? words}</Text>
        {fix === null ? null : (
          <Anchor
            size="sm"
            renderRoot={(props) => (
              <Link {...props} to="/settings/$section" params={{ section: fix.section }} />
            )}
            onClick={onClose}
          >
            {fix.label}
          </Anchor>
        )}
      </Stack>
    </Alert>
  );
}

/** Who gets the link, where it opens, how long it lasts, and Make Link. */
export function ShareForm({
  target,
  check,
  checkError,
  onMade,
  onWaysToLimit,
  onClose,
}: {
  readonly target: ShareTarget;
  /** What Share would refuse now; null while it is being read. */
  readonly check: ShareCheckDto | null;
  /** Why the check could not be read; null while it is being read or once it was. */
  readonly checkError: string | null;
  /** Opens Ways to limit this, which the dialog draws beside itself so Escape closes only that. */
  readonly onWaysToLimit: (reviewer: string | null) => void;
  readonly onMade: (id: ReviewLinkId) => void;
  readonly onClose: () => void;
}) {
  const people = usePeople().data ?? [];
  const projects = useProjects().data;
  const create = useCreateReviewLink();
  const [name, setName] = useState('');
  const [expiresIn, setExpiresIn] = useState<ReviewLinkExpiry>(ReviewLinkExpiry.Week);
  const [password, setPassword] = useState('');
  const own = target.route ?? '/';
  const [route, setRoute] = useState(own);
  const routes = [
    own,
    ...new Set(
      (projects?.find((p) => p.id === target.projectId)?.areas ?? [])
        .map((area) => area.route)
        .filter((r): r is NonNullable<typeof r> => r !== undefined && r !== own),
    ),
  ];
  const asked = people.filter((p) => !p.isBuilder);
  const trimmed = name.trim();
  const reviewer = trimmed === '' ? null : trimmed;
  const refusal = check?.refusal ?? null;
  const weak = password !== '' && password.length < PASSWORD_MIN;
  const off = refusal !== null || check === null;
  const made =
    create.error instanceof DaemonRequestError && create.error.status === 409 ? create.error : null;
  const body: CreateReviewLinkBody = {
    taskId: target.taskId,
    route,
    name: trimmed,
    stakeholderId: asked.find((p) => p.name === trimmed)?.id ?? null,
    expiresIn,
    password: password === '' ? null : password,
  };
  return (
    <>
      <Text size="sm" c="dimmed">
        {`${reviewer ?? 'The reviewer'} gets a snapshot of ${target.pageLabel}, including its uncommitted edits and the shared changes it needs. Make another link to share later edits.`}
      </Text>
      {checkError === null ? null : (
        <Text size="sm" c="red">
          {checkError}
        </Text>
      )}
      {refusal === null ? null : (
        <Refusal words={refusal.words} fix={fixOf(refusal.code)} onClose={onClose} />
      )}
      {made === null || refusal !== null ? null : (
        <Refusal words={made.message} fix={null} onClose={onClose} />
      )}
      <Stack gap="sm">
        <Autocomplete
          label="Reviewer"
          description="Someone you already ask, or any name you type. It's on their notes."
          placeholder="Pick someone or type a name"
          data={
            asked.length === 0 ? [] : [{ group: 'People you ask', items: asked.map((p) => p.name) }]
          }
          value={name}
          maxLength={80}
          disabled={off}
          onChange={setName}
        />
        <Select
          label="Opens On"
          data={routes}
          value={route}
          allowDeselect={false}
          disabled={off}
          onChange={(value) => {
            if (value !== null) setRoute(value);
          }}
        />
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            Expires
          </Text>
          <SegmentedControl
            size="xs"
            data={EXPIRY}
            value={expiresIn}
            disabled={off}
            style={{ alignSelf: 'flex-start' }}
            onChange={(value) => {
              const next = EXPIRY.find((e) => e.value === value);
              if (next !== undefined) setExpiresIn(next.value);
            }}
          />
        </Stack>
        <PasswordInput
          label="Password"
          description="Optional. Send it apart from the link."
          placeholder="None"
          value={password}
          disabled={off}
          error={weak ? `At least ${String(PASSWORD_MIN)} characters` : null}
          onChange={(event) => {
            setPassword(event.currentTarget.value);
          }}
        />
      </Stack>
      <SandboxAlert
        reviewer={reviewer ?? 'the reviewer'}
        onWaysToLimit={() => {
          onWaysToLimit(reviewer);
        }}
      />
      {create.isError && made === null ? (
        <Text size="xs" c="red">
          {create.error.message}
        </Text>
      ) : null}
      <Group justify="flex-end" gap="xs">
        <Button variant="default" onClick={onClose}>
          Cancel
        </Button>
        <Button
          disabled={off || trimmed === '' || weak}
          loading={create.isPending}
          onClick={() => {
            create.mutate(body, {
              onSuccess: (answer) => {
                onMade(answer.link.id);
              },
            });
          }}
        >
          Make Link
        </Button>
      </Group>
    </>
  );
}
