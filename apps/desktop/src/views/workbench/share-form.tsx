import {
  OnboardingState,
  ReviewLinkExpiry,
  ShareRefusalCode,
  type CreateReviewLinkBody,
  type OnboardingRunDto,
  type ReviewLinkId,
  type ShareCheckDto,
  type TaskId,
  type ProjectId,
  type PassId,
} from '@10db/contracts';
import {
  Alert,
  Autocomplete,
  Button,
  PasswordInput,
  SegmentedControl,
  Select,
  Stack,
  Text,
} from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import { useState } from 'react';
import { DaemonRequestError } from '../../daemon/client';
import { useOnboarding } from '../../daemon/onboarding-queries';
import { usePeople } from '../../daemon/people';
import { useProjects } from '../../daemon/queries';
import { useCreateReviewLink } from '../../daemon/review-link-queries';
import { SettingsSectionKey } from '../settings/sections';
import { ModalActions } from '../../shell/modal-actions';
import { SettingsLink } from '../settings/settings-link';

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

/** The one step the app's setup still needs before a page of it can be shared, and what its link says. */
function setupStep(run: OnboardingRunDto | null): {
  readonly words: string;
  readonly label: string;
} {
  switch (run?.state) {
    case undefined:
      return {
        words: "10db hasn't set up this app yet. Set it up once, then you can share it.",
        label: 'Set up the app',
      };
    case OnboardingState.Noticing:
    case OnboardingState.Proving:
    case OnboardingState.Repairing:
      return {
        words: "10db is still setting up this app. You can share it once that's done.",
        label: "See how it's going",
      };
    case OnboardingState.Proved:
      return {
        words: 'Setup worked. Commit 10db.json, then you can share this page.',
        label: 'Review and commit',
      };
    case OnboardingState.Committed:
      if (run.commit?.merged === true)
        return {
          words:
            '10db.json changed since setup. Set the app up again, then you can share this page.',
          label: 'Set up again',
        };
      return {
        words: "Setup's pull request isn't merged yet. Once it is, you can share this page.",
        label: 'See the pull request',
      };
    case OnboardingState.Failed:
      return {
        words: "Setup couldn't start this app in a copy, so there is nothing to share yet.",
        label: 'See what went wrong',
      };
    case OnboardingState.NoApp:
      return {
        words: '10db found no app in this project to share.',
        label: 'Add a start command',
      };
  }
}

/**
 * Where the one fix for a refusal is, or null when there is none. Where the dialog links the fix, it says the
 * problem in its own words (`words`, or the daemon's when null) and names the place only once, in the link.
 */
function fixOf(code: ShareRefusalCode, run: OnboardingRunDto | null) {
  switch (code) {
    case ShareRefusalCode.NoRouter:
      return {
        section: null,
        label: 'Set Up Review Links',
        words: 'Review links need a one-time setup first.',
      };
    case ShareRefusalCode.NoApp:
      return { section: SettingsSectionKey.PagesAndPictures, ...setupStep(run) };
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
  onSetUp,
  onClose,
}: {
  readonly words: string;
  readonly fix: ReturnType<typeof fixOf>;
  readonly onSetUp: () => void;
  readonly onClose: () => void;
}) {
  return (
    <Alert variant="light" color="yellow" icon={<IconAlertTriangle size={16} />} p="sm">
      <Stack gap={fix?.section === null ? 'xs' : 4} align="flex-start">
        <Text size="sm">{fix?.words ?? words}</Text>
        {fix === null ? null : fix.section === null ? (
          <Button size="xs" onClick={onSetUp}>
            {fix.label}
          </Button>
        ) : (
          <SettingsLink section={fix.section} onClick={onClose}>
            {fix.label}
          </SettingsLink>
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
  onSetUp,
  onClose,
}: {
  readonly target: ShareTarget;
  /** What Share would refuse now; null while it is being read. */
  readonly check: ShareCheckDto | null;
  /** Why the check could not be read; null while it is being read or once it was. */
  readonly checkError: string | null;
  readonly onMade: (id: ReviewLinkId) => void;
  /** Opens Set Up Review Links, while this Mac has no router. */
  readonly onSetUp: () => void;
  readonly onClose: () => void;
}) {
  const people = usePeople().data ?? [];
  const projects = useProjects().data;
  const setup = useOnboarding(target.projectId);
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
      <Stack gap={6}>
        <Text size="sm">
          {`${reviewer ?? 'The reviewer'} can use your app as it is now, signed in, in a copy of its own.`}
        </Text>
        <Text size="sm" c="dimmed">
          Anyone with the link can open it and read this project&apos;s code.
        </Text>
      </Stack>
      {checkError === null ? null : (
        <Text size="sm" c="red">
          {checkError}
        </Text>
      )}
      {refusal === null || (refusal.code === ShareRefusalCode.NoApp && setup.isPending) ? null : (
        <Refusal
          words={refusal.words}
          fix={fixOf(refusal.code, setup.data ?? null)}
          onSetUp={onSetUp}
          onClose={onClose}
        />
      )}
      {made === null || refusal !== null ? null : (
        <Refusal words={made.message} fix={null} onSetUp={onSetUp} onClose={onClose} />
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
      {create.isError && made === null ? (
        <Text size="xs" c="red">
          {create.error.message}
        </Text>
      ) : null}
      <ModalActions>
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
      </ModalActions>
    </>
  );
}
