import {
  ReviewRouterStatusDto,
  RouterSetupStep,
  type ConnectReviewRouterBody,
  type RouterSetupDto,
} from '@10db/contracts';
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Loader,
  Modal,
  Paper,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
} from '@mantine/core';
import { IconAlertTriangle, IconArrowUpRight, IconCheck, IconCircle } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { readJson } from '../../daemon/client';
import { useDaemon } from '../../daemon/provider';
import { reviewRouterKeys, useReviewRouter } from '../../daemon/review-link-queries';
import {
  useEndRouterSetup,
  useIsStartingRouterSetup,
  useRouterSetup,
  useStartRouterSetup,
} from '../../daemon/router-setup-queries';
import { openSignInPage } from '../../desktop/tauri';
import { useRemoteHost } from '../../hosts/remote-host';
import { showPageNotOpened } from '../../shell/page-not-opened';
import { STEPS_GUIDE, TestResult, useRoadTest } from './review-road-test';
import { ModalActions } from '../../shell/modal-actions';

const TITLE = 'Set Up Review Links';
const SIGN_UP = 'https://dash.cloudflare.com/sign-up';
const FIND_A_NAME = 'https://dash.cloudflare.com/?to=/:account/registrar/register';

/** What Connect takes from the window or a paired device: the router's address and its setup key. */
function useConnectByHand() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (body: ConnectReviewRouterBody) =>
      readJson(await client['review-router'].connect.$post({ json: body }), ReviewRouterStatusDto),
    onSuccess: (status) => queryClient.setQueryData(reviewRouterKeys.all, status),
    onSettled: () => queryClient.invalidateQueries({ queryKey: reviewRouterKeys.all }),
  });
}

function Problem({ children }: { readonly children: string }) {
  return (
    <Alert variant="light" color="yellow" icon={<IconAlertTriangle size={16} />} p="sm">
      <Text size="sm">{children}</Text>
    </Alert>
  );
}

/** One thing a link needs: what it is for, what it costs, and where to get it or that it was found. */
function Need({
  n,
  title,
  cost,
  why,
  found,
  action,
  url,
}: {
  readonly n: number;
  readonly title: string;
  readonly cost: string;
  readonly why: string;
  /** What was found of it, or null while it isn't known or isn't there. */
  readonly found: string | null;
  readonly action: string;
  readonly url: string;
}) {
  return (
    <Group gap="md" wrap="nowrap" align="flex-start" px="md" py="sm">
      <ThemeIcon size={24} radius="xl" variant="light" color={found === null ? 'gray' : 'teal'}>
        {found === null ? (
          <Text size="xs" fw={600}>
            {n}
          </Text>
        ) : (
          <IconCheck size={14} aria-hidden />
        )}
      </ThemeIcon>
      <Stack gap={2} flex={1}>
        <Group gap="xs">
          <Text size="sm" fw={500}>
            {title}
          </Text>
          {found === null ? (
            <Badge size="sm" variant="light" color="gray" tt="none">
              {cost}
            </Badge>
          ) : null}
        </Group>
        <Text size="xs" c="dimmed">
          {found ?? why}
        </Text>
      </Stack>
      {found === null ? (
        <Button
          variant="default"
          size="xs"
          rightSection={<IconArrowUpRight size={14} aria-hidden />}
          onClick={() => {
            openSignInPage(url).catch(() => {
              showPageNotOpened(url);
            });
          }}
        >
          {action}
        </Button>
      ) : (
        <Text size="sm" c="dimmed">
          You have this
        </Text>
      )}
    </Group>
  );
}

const listed = (names: readonly string[]): string => names.join(', ');

function Needs({ setup }: { readonly setup: RouterSetupDto | null }) {
  const accounts = setup?.accounts ?? [];
  const domains = setup?.domains ?? [];
  return (
    <Paper withBorder radius="md">
      <Need
        n={1}
        title="A Cloudflare account"
        cost="Free"
        why="Cloudflare is the company that carries visitors from the internet to this Mac. Use an account just for this."
        found={accounts.length === 0 ? null : listed(accounts)}
        action="Create Account"
        url={SIGN_UP}
      />
      <Divider />
      <Need
        n={2}
        title="A web address for your links"
        cost="Paid yearly"
        why="Every link needs a public address, such as yourname-review.page. Buy a new one, not the one your product uses. Cloudflare shows the price first."
        found={domains.length === 0 ? null : listed(domains)}
        action="Find a Name"
        url={FIND_A_NAME}
      />
      <Divider />
      <Need
        n={3}
        title="10db's link service"
        cost="Free"
        why="A small program in your Cloudflare account that lets in only the people you send a link to."
        found={null}
        action="Show Steps"
        url={STEPS_GUIDE}
      />
    </Paper>
  );
}

function WhatYouNeed({
  problem,
  starting,
  onConnect,
  onByHand,
}: {
  readonly problem: string | null;
  readonly starting: boolean;
  readonly onConnect: () => void;
  readonly onByHand: () => void;
}) {
  return (
    <Stack gap="md">
      {problem === null ? null : <Problem>{problem}</Problem>}
      <Text size="sm">
        To open your app from anywhere, a link needs these three things. You set them up once.
      </Text>
      <Needs setup={null} />
      <Text size="xs" c="dimmed">
        Not sure what you already have? Press Connect Cloudflare and 10db checks for you. When all
        three are there, it sets up this Mac and tests a link. People can reach this Mac only while
        a link is live.
      </Text>
      <ModalActions
        start={
          <Anchor size="xs" c="dimmed" component="button" type="button" onClick={onByHand}>
            I have an address and a setup key
          </Anchor>
        }
      >
        <Button
          loading={starting}
          rightSection={<IconArrowUpRight size={14} aria-hidden />}
          onClick={onConnect}
        >
          Connect Cloudflare
        </Button>
      </ModalActions>
    </Stack>
  );
}

function Missing({
  setup,
  starting,
  problem,
  onConnect,
}: {
  readonly setup: RouterSetupDto;
  readonly starting: boolean;
  readonly problem: string | null;
  readonly onConnect: () => void;
}) {
  return (
    <Stack gap="md">
      {problem === null ? null : <Problem>{problem}</Problem>}
      <Text size="sm">
        {setup.domains.length === 0
          ? 'This account has no web address and no link service yet. If they are in another account, connect again and tick that one.'
          : 'One thing is missing: this account has no link service yet. If it is in another account, connect again and tick that one.'}
      </Text>
      <Needs setup={setup} />
      <ModalActions>
        <Button
          loading={starting}
          rightSection={<IconArrowUpRight size={14} aria-hidden />}
          onClick={onConnect}
        >
          Connect Again
        </Button>
      </ModalActions>
    </Stack>
  );
}

const ON_THE_PAGE = [
  'Tick the account you use for review links, and only that one.',
  'Press Review permissions.',
  'Press Authorize.',
];

function Waiting({
  url,
  ending,
  onCancel,
}: {
  readonly url: string;
  readonly ending: boolean;
  readonly onCancel: () => void;
}) {
  return (
    <Stack gap="md">
      <Group gap="md" wrap="nowrap" align="flex-start">
        <Loader size={20} mt={2} />
        <Stack gap="xs">
          <Text fw={500}>Finish on the Cloudflare page</Text>
          <Text size="sm" c="dimmed">
            It opened in your browser. Sign in if it asks, then:
          </Text>
          <Stack gap={4}>
            {ON_THE_PAGE.map((line, i) => (
              <Text key={line} size="sm">
                {`${String(i + 1)}. ${line}`}
              </Text>
            ))}
          </Stack>
        </Stack>
      </Group>
      <Divider />
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          What you are allowing
        </Text>
        <Text size="xs" c="dimmed">
          10db may edit the Workers in the account you tick, and read its name and web addresses.
          Your link service is a Worker. 10db puts a new setup key on it, then gives the permission
          back before it connects this Mac. It never saves it.
        </Text>
        <Text size="xs" c="dimmed">
          Cloudflare also notes that 10db has not verified a domain. That is expected.
        </Text>
      </Stack>
      <ModalActions>
        <Button variant="default" loading={ending} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="default"
          onClick={() => {
            openSignInPage(url).catch(() => {
              showPageNotOpened();
            });
          }}
        >
          Open the Page Again
        </Button>
      </ModalActions>
    </Stack>
  );
}

const Mark = { Done: 'done', Now: 'now', Next: 'next' } as const;
type Mark = (typeof Mark)[keyof typeof Mark];

function Line({
  mark,
  hint,
  children,
}: {
  readonly mark: Mark;
  /** Said under the step while it runs. */
  readonly hint?: string;
  readonly children: string;
}) {
  return (
    <Group gap="sm" wrap="nowrap" align="flex-start">
      <Box w={16} h={20} style={{ flex: 'none', display: 'grid', placeItems: 'center' }}>
        {mark === Mark.Done ? (
          <IconCheck size={16} color="var(--mantine-color-teal-filled)" aria-label="Done" />
        ) : mark === Mark.Now ? (
          <Loader size={14} />
        ) : (
          <IconCircle size={14} color="var(--mantine-color-dimmed)" aria-hidden />
        )}
      </Box>
      <Stack gap={2}>
        <Text size="sm" {...(mark === Mark.Next ? { c: 'dimmed' } : {})}>
          {children}
        </Text>
        {hint !== undefined && mark === Mark.Now ? (
          <Text size="xs" c="dimmed">
            {hint}
          </Text>
        ) : null}
      </Stack>
    </Group>
  );
}

function Progress({
  setup,
  ending,
  onCancel,
}: {
  readonly setup: RouterSetupDto;
  readonly ending: boolean;
  readonly onCancel: () => void;
}) {
  const at = [
    RouterSetupStep.Finding,
    RouterSetupStep.Connecting,
    RouterSetupStep.Testing,
  ].findIndex((step) => step === setup.step);
  const mark = (i: number): Mark => (i < at ? Mark.Done : i === at ? Mark.Now : Mark.Next);
  return (
    <Stack gap="md">
      <Text size="sm">Nothing more for you to do.</Text>
      <Stack gap="sm">
        <Line mark={Mark.Done}>Signed in to Cloudflare</Line>
        <Line mark={mark(0)}>
          {setup.domain === null
            ? 'Finding your link service'
            : `Found your link service at ${setup.domain}`}
        </Line>
        <Line mark={mark(1)}>
          {mark(1) === Mark.Done ? 'Connected this Mac' : 'Connecting this Mac'}
        </Line>
        <Line
          mark={mark(2)}
          hint="This can take up to 5 minutes the first time, while Cloudflare learns the way to this Mac. You can close this window: the test carries on."
        >
          Testing a link
        </Line>
      </Stack>
      {/* Nothing is changed until this Mac is being connected; from there it finishes by itself. */}
      {setup.step === RouterSetupStep.Finding ? (
        <ModalActions>
          <Button variant="default" loading={ending} onClick={onCancel}>
            Cancel
          </Button>
        </ModalActions>
      ) : null}
    </Stack>
  );
}

function Ready({ onClose }: { readonly onClose: () => void }) {
  const lastTest = useReviewRouter().data?.lastTest ?? null;
  const test = useRoadTest();
  const navigate = useNavigate();
  const result = test.data ?? lastTest;
  const works = result?.failure === null;
  return (
    <Stack gap="md">
      <Group gap="md" wrap="nowrap" align="flex-start">
        <ThemeIcon size={24} radius="xl" variant="light" color={works ? 'teal' : 'yellow'}>
          {works ? (
            <IconCheck size={14} aria-hidden />
          ) : (
            <IconAlertTriangle size={14} aria-hidden />
          )}
        </ThemeIcon>
        <Stack gap={4}>
          <Text fw={500}>
            {works
              ? 'A test link reached this Mac'
              : "Connected, but a test link didn't get through"}
          </Text>
          {works ? (
            <Text size="sm" c="dimmed" style={{ textWrap: 'pretty' }}>
              To share, open a page in the UI Workbench and choose Share for Review.
            </Text>
          ) : result === null ? null : (
            <TestResult result={result} />
          )}
          {test.isError ? (
            <Text size="xs" c="red">
              {test.error.message}
            </Text>
          ) : null}
        </Stack>
      </Group>
      <ModalActions>
        <Button variant="default" onClick={onClose}>
          Done
        </Button>
        {works ? (
          <Button
            onClick={() => {
              onClose();
              void navigate({ to: '/workbench' });
            }}
          >
            Open Workbench
          </Button>
        ) : (
          <Button
            loading={test.isPending}
            onClick={() => {
              test.mutate();
            }}
          >
            Test Again
          </Button>
        )}
      </ModalActions>
    </Stack>
  );
}

/** For a router someone else set up, or an account 10db can't sign in to: the address and key its deploy printed. */
function ByHand({
  onBack,
  onDone,
}: {
  /** Null where there is nothing to go back to. */
  readonly onBack: (() => void) | null;
  readonly onDone: () => void;
}) {
  const host = useRemoteHost();
  const connect = useConnectByHand();
  const [address, setAddress] = useState('');
  const [setupKey, setSetupKey] = useState('');
  return (
    <Stack gap="md">
      <Text size="sm">
        Whoever set up the link service was shown both when they finished. The key is used once, and
        10db never keeps it.
      </Text>
      <TextInput
        label="Address"
        placeholder="https://control.example.com"
        value={address}
        onChange={(event) => {
          setAddress(event.currentTarget.value);
        }}
      />
      <PasswordInput
        label="Setup Key"
        value={setupKey}
        onChange={(event) => {
          setSetupKey(event.currentTarget.value);
        }}
      />
      {connect.isError ? (
        <Text size="xs" c="red">
          {connect.error.message}
        </Text>
      ) : null}
      <ModalActions>
        {onBack === null ? null : (
          <Button variant="default" onClick={onBack}>
            Back
          </Button>
        )}
        <Button
          disabled={address.trim() === '' || setupKey === ''}
          loading={connect.isPending}
          onClick={() => {
            connect.mutate({ address: address.trim(), setupKey }, { onSuccess: onDone });
          }}
        >
          {`Connect ${host?.name ?? 'This Mac'}`}
        </Button>
      </ModalActions>
    </Stack>
  );
}

/**
 * The setup from a paired device. Cloudflare's page comes back to a localhost address, which is only the Mac's when
 * the page was opened there, so this says where to sign in and connects by address and key.
 */
function FromAnotherDevice({
  name,
  onDone,
}: {
  readonly name: string;
  readonly onDone: () => void;
}) {
  return (
    <Stack gap="md">
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          {`Sign in to Cloudflare in 10db on ${name}`}
        </Text>
        <Text size="sm" c="dimmed">
          {`Cloudflare's page has to finish on the Mac that runs 10db. Open Settings › Remote Access › Review Links there, and 10db does the rest.`}
        </Text>
      </Stack>
      <Divider />
      <Text size="sm" fw={500}>
        Or connect from here with an address and a setup key
      </Text>
      <ByHand onBack={null} onDone={onDone} />
    </Stack>
  );
}

function SetupBody({ onClose }: { readonly onClose: () => void }) {
  const query = useRouterSetup();
  const start = useStartRouterSetup();
  const end = useEndRouterSetup();
  const [byHand, setByHand] = useState(false);
  const setup = query.data ?? null;
  const cancel = (): void => {
    end.mutate();
  };
  const connect = (): void => {
    start.mutate(undefined, {
      onSuccess: (started) => {
        // A blocked page is opened from the waiting view's own button.
        if (started.authorizeUrl !== null)
          void openSignInPage(started.authorizeUrl).catch(() => undefined);
      },
    });
  };
  const failed = start.isError ? start.error.message : query.isError ? query.error.message : null;
  if (byHand)
    return (
      <ByHand
        onBack={() => {
          setByHand(false);
        }}
        onDone={onClose}
      />
    );
  switch (setup?.step) {
    case RouterSetupStep.Waiting:
      return <Waiting url={setup.authorizeUrl ?? ''} ending={end.isPending} onCancel={cancel} />;
    case RouterSetupStep.Finding:
    case RouterSetupStep.Connecting:
    case RouterSetupStep.Testing:
      return <Progress setup={setup} ending={end.isPending} onCancel={cancel} />;
    case RouterSetupStep.Ready:
      return <Ready onClose={onClose} />;
    case RouterSetupStep.Missing:
      return (
        <Missing setup={setup} starting={start.isPending} problem={failed} onConnect={connect} />
      );
    case RouterSetupStep.Idle:
    case RouterSetupStep.Stopped:
    case undefined:
      return (
        <WhatYouNeed
          problem={failed ?? setup?.message ?? null}
          starting={start.isPending}
          onConnect={connect}
          onByHand={() => {
            setByHand(true);
          }}
        />
      );
  }
}

/**
 * Set Up Review Links: what a link needs, then one sign-in to Cloudflare, after which 10db finds the router,
 * connects this Mac and tests it. A paired device can't sign in, and connects by address and key. Opened from
 * Settings, the Workbench and Share for Review. Closing it ends a
 * sign-in still waiting and clears an outcome; steps 10db runs by itself carry on.
 */
export function ReviewLinksSetup({
  opened,
  onClose,
}: {
  readonly opened: boolean;
  readonly onClose: () => void;
}) {
  const host = useRemoteHost();
  const step = useRouterSetup().data?.step ?? RouterSetupStep.Idle;
  const tested = useReviewRouter().data?.lastTest?.failure === null;
  const starting = useIsStartingRouterSetup();
  const end = useEndRouterSetup();
  const close = (): void => {
    if (
      starting ||
      step === RouterSetupStep.Waiting ||
      step === RouterSetupStep.Ready ||
      step === RouterSetupStep.Missing ||
      step === RouterSetupStep.Stopped
    )
      end.mutate();
    onClose();
  };
  return (
    <Modal
      // Inside a dialog's `Modal.Stack`, Escape closes this one alone.
      stackId="review-links-setup"
      opened={opened}
      onClose={close}
      title={
        step !== RouterSetupStep.Ready
          ? TITLE
          : tested
            ? 'Review Links Are Ready'
            : 'This Mac Is Connected'
      }
      centered
      size={520}
    >
      {/* Mounted per opening, so each starts from what a link needs. */}
      {host === null ? (
        <SetupBody onClose={close} />
      ) : (
        <FromAnotherDevice name={host.name} onDone={close} />
      )}
    </Modal>
  );
}
