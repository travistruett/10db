import { OnboardingState, type OnboardingRunDto } from '@10db/contracts';
import {
  AspectRatio,
  Box,
  Button,
  Checkbox,
  Code,
  Group,
  Image,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { useState } from 'react';
import {
  useOnboardingActions,
  useOnboardingFile,
  useOnboardingPicture,
} from '../../daemon/onboarding-queries';
import { pictureFrameClass } from '../../conversation';
import { CodeSpans } from '../../shell/code-spans';
import { HostNames } from './host-names';
import { judgedHosts } from './allowed-names';

/** What the proof worked out, in the order the builder reads it, as a bordered table beside the picture. */
function Facts({ proof }: { readonly proof: NonNullable<OnboardingRunDto['proof']> }) {
  const rows: readonly (readonly [string, string])[] = [
    ['App', proof.worked.app],
    ['Sign-in', proof.worked.signIn],
    ['Copies', proof.worked.copies],
    ['Pages', proof.worked.pages],
    ['Clean-up', proof.worked.cleanUp],
  ];
  return (
    // Rounded as the picture frame beside it is; the box draws the border, so the table's own is off.
    <Paper withBorder radius="sm" style={{ overflow: 'hidden' }}>
      <Table
        variant="vertical"
        layout="fixed"
        fz="sm"
        verticalSpacing="xs"
        aria-label="What 10db set up"
      >
        <Table.Tbody>
          {rows.map(([label, text]) => (
            <Table.Tr key={label}>
              <Table.Th w={120} c="dimmed" fw={400}>
                {label}
              </Table.Th>
              <Table.Td>
                <CodeSpans text={text} />
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Paper>
  );
}

/** Where the picture was taken, in words: "Home page · copy amber-fox at 843f148". */
function pictureCaption(proof: NonNullable<OnboardingRunDto['proof']>): string {
  const page = proof.route === null ? null : proof.route === '/' ? 'Home page' : proof.route;
  return [page, `copy ${proof.copyName} at ${proof.sha.slice(0, 7)}`]
    .filter((part) => part !== null)
    .join(' · ');
}

/** The file the draft would make and what it changes of the base's, read when asked. */
function DraftFile({ run }: { readonly run: OnboardingRunDto }) {
  const file = useOnboardingFile(run.projectId, true);
  if (file.isPending) return <Text size="sm">Reading the file…</Text>;
  if (file.isError)
    return (
      <Text size="sm" c="red" role="alert">
        {file.error.message}
      </Text>
    );
  return (
    <Stack gap="xs">
      <Code block fz="xs" aria-label="10db.json">
        {file.data.text}
      </Code>
      {file.data.diff === '' ? null : (
        <Code block fz="xs" aria-label="What it changes">
          {file.data.diff}
        </Code>
      )}
    </Stack>
  );
}

/**
 * A proved run: the picture of the signed-in first page beside what was worked out, and the ways forward. Commit
 * puts the draft in the project (a pull request, or the folder's base); Not Now leaves it for later.
 */
export function Proof({ run }: { readonly run: OnboardingRunDto }) {
  const { proof } = run;
  const picture = useOnboardingPicture(run.projectId, proof?.at ?? null);
  const actions = useOnboardingActions(run.projectId);
  const [file, setFile] = useState(false);
  const [keepHosts, setKeepHosts] = useState(true);
  if (proof === null) return null;
  const proved = run.state === OnboardingState.Proved;
  // A run that changed nothing has no Commit to keep its hosts on; the judge's hosts wait for this click.
  const judged = judgedHosts(run.runHosts);
  const unchangedWithJudged =
    run.state === OnboardingState.Committed && run.branchChanges.length === 0 && judged.length > 0;
  return (
    <Stack gap="md" data-onboarding-proof>
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg" style={{ alignItems: 'start' }}>
        <Facts proof={proof} />
        <Stack gap={4}>
          <AspectRatio ratio={16 / 10}>
            <Box className={pictureFrameClass}>
              {picture.data !== undefined ? (
                <Image
                  src={picture.data}
                  alt="The app's first page, signed in"
                  h="100%"
                  fit="cover"
                  style={{ objectPosition: 'top' }}
                />
              ) : picture.isError ? (
                <Text size="sm" c="dimmed" p="sm">
                  The picture couldn&apos;t be read.
                </Text>
              ) : (
                <Skeleton h="100%" radius={0} role="status" aria-label="Loading the picture" />
              )}
            </Box>
          </AspectRatio>
          <Text size="xs" c="dimmed">
            {pictureCaption(proof)}
          </Text>
        </Stack>
      </SimpleGrid>
      {file ? <DraftFile run={run} /> : null}
      {proved && run.runHosts.length > 0 ? (
        <Checkbox
          size="sm"
          checked={keepHosts}
          onChange={(event) => {
            setKeepHosts(event.currentTarget.checked);
          }}
          label="Keep these downloads for tasks and checks"
          description={<HostNames hosts={run.runHosts} />}
        />
      ) : null}
      {unchangedWithJudged ? (
        <Group gap="sm" align="center" wrap="nowrap" data-onboarding-keep-hosts>
          <Text size="sm" style={{ minWidth: 0 }}>
            <HostNames hosts={judged} />
          </Text>
          {actions.keepHosts.isSuccess ? (
            <Text size="sm" c="dimmed" style={{ flexShrink: 0 }}>
              Kept for tasks and checks.
            </Text>
          ) : (
            <Button
              size="xs"
              variant="default"
              style={{ flexShrink: 0 }}
              loading={actions.keepHosts.isPending}
              onClick={() => {
                actions.keepHosts.mutate();
              }}
            >
              Keep these downloads for tasks and checks
            </Button>
          )}
        </Group>
      ) : null}
      {unchangedWithJudged && actions.keepHosts.error !== null ? (
        <Text size="xs" c="red" role="alert">
          {actions.keepHosts.error.message}
        </Text>
      ) : null}
      <Group justify="space-between" align="center" gap="sm" wrap="nowrap">
        <Box style={{ minWidth: 0 }}>
          {actions.commit.error !== null ? (
            <Text size="xs" c="red" role="alert">
              {actions.commit.error.message}
            </Text>
          ) : actions.notNow.error !== null ? (
            <Text size="xs" c="red" role="alert">
              {actions.notNow.error.message}
            </Text>
          ) : actions.notNow.isSuccess ? (
            <Text size="xs" c="dimmed">
              Left for later; the start page keeps the review.
            </Text>
          ) : run.state === OnboardingState.Committed && run.commit !== null ? (
            <Text size="xs" c="dimmed">
              {run.commit.merged
                ? '10db.json is in the project.'
                : run.commit.url === null
                  ? '10db.json is committed to your folder.'
                  : `10db.json is in a pull request: ${run.commit.url}`}
            </Text>
          ) : proved ? (
            <Text size="xs" c="dimmed">
              Not committed yet.
            </Text>
          ) : null}
        </Box>
        <Group gap="sm" wrap="nowrap" style={{ flexShrink: 0 }}>
          {proved ? (
            <Button
              variant="subtle"
              loading={actions.notNow.isPending}
              disabled={actions.notNow.isSuccess}
              onClick={() => {
                actions.notNow.mutate();
              }}
            >
              Not Now
            </Button>
          ) : null}
          <Button
            variant="default"
            onClick={() => {
              setFile(!file);
            }}
          >
            {file ? 'Hide the File' : 'See the File'}
          </Button>
          {proved ? (
            <Button
              loading={actions.commit.isPending}
              onClick={() => {
                actions.commit.mutate({ keepHosts: run.runHosts.length > 0 ? keepHosts : true });
              }}
            >
              Commit 10db.json
            </Button>
          ) : null}
        </Group>
      </Group>
    </Stack>
  );
}
