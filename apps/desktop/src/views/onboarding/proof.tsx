import {
  Delivery,
  OnboardingState,
  PROJECT_FILE_NAME,
  type OnboardingFileDto,
  type OnboardingRunDto,
  type ProjectViewDto,
} from '@10db/contracts';
import {
  AspectRatio,
  Box,
  Button,
  Checkbox,
  Code,
  Group,
  Image,
  Loader,
  Paper,
  ScrollArea,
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
import { useProjects } from '../../daemon/queries';
import { pictureFrameClass } from '../../conversation';
import { CodeSpans } from '../../shell/code-spans';
import { ExternalLink } from '../board/pull-request-link';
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

/** The tallest the file grows before it scrolls, so a long one never pushes Commit off the screen. */
const FILE_MAX_HEIGHT = 260;

/** A new file's changes are its text again, line for line; an existing file's are worth their own block. */
function changesAnExistingFile({ text, diff }: OnboardingFileDto): boolean {
  const added = text.split('\n').filter((line) => line !== '');
  return diff !== '' && diff !== added.map((line) => `+ ${line}`).join('\n');
}

/** What the file is for, and what committing it changes for a pass. */
function purpose(run: OnboardingRunDto, inPassesNow: boolean): string {
  const what = 'Tells 10db how to run this app.';
  if (run.state !== OnboardingState.Proved) return what;
  return inPassesNow
    ? `${what} The Workbench already uses it, and committing keeps it in your repo.`
    : `${what} The Workbench can use it once it is committed.`;
}

/** What the project's repository gets: the file in full, what it is for, and every other file the setup changed. */
function RepoFile({
  run,
  inPassesNow,
}: {
  readonly run: OnboardingRunDto;
  readonly inPassesNow: boolean;
}) {
  const file = useOnboardingFile(run.projectId);
  const others = run.branchChanges.filter((path) => path !== PROJECT_FILE_NAME);
  return (
    <Stack gap="xs">
      <Stack gap={2}>
        <Text size="sm" fw={600}>
          {PROJECT_FILE_NAME}
        </Text>
        <Text size="sm" c="dimmed">
          {purpose(run, inPassesNow)}
        </Text>
      </Stack>
      {file.isPending ? (
        <Skeleton h={120} radius="sm" role="status" aria-label="Reading the file" />
      ) : file.isError ? (
        <Text size="sm" c="red" role="alert">
          {file.error.message}
        </Text>
      ) : (
        <>
          <ScrollArea.Autosize mah={FILE_MAX_HEIGHT}>
            <Code block fz="xs" aria-label={PROJECT_FILE_NAME}>
              {file.data.text.trimEnd()}
            </Code>
          </ScrollArea.Autosize>
          {changesAnExistingFile(file.data) ? (
            <ScrollArea.Autosize mah={FILE_MAX_HEIGHT}>
              <Code block fz="xs" aria-label="What it changes">
                {file.data.diff}
              </Code>
            </ScrollArea.Autosize>
          ) : null}
        </>
      )}
      {others.length === 0 ? null : (
        <Text size="sm">
          <CodeSpans text={`Also changes ${others.map((path) => `\`${path}\``).join(', ')}`} />
        </Text>
      )}
    </Stack>
  );
}

/** How the commit lands, said before the click, or where it is after it; empty until the project is read. */
function landingWords(run: OnboardingRunDto, project: ProjectViewDto | undefined): string {
  if (run.state === OnboardingState.Committed) {
    if (run.commit === null) return '';
    if (run.commit.merged) return '10db.json is in your repo.';
    return run.commit.url === null
      ? '10db.json is committed to your folder.'
      : '10db.json is in a pull request. It joins your repo when that merges.';
  }
  if (project === undefined) return '';
  return project.delivery === Delivery.PullRequest
    ? 'Opens a pull request. Nothing lands in your repo until it merges.'
    : `Adds a commit to ${project.baseBranch} in your folder.`;
}

/**
 * A proved run: the picture of the signed-in first page beside what was worked out, the file the repository gets,
 * and Commit, which puts it there (a pull request, or the folder's base). Closing the card leaves it for later.
 */
export function Proof({ run }: { readonly run: OnboardingRunDto }) {
  const { proof } = run;
  const picture = useOnboardingPicture(run.projectId, proof?.at ?? null);
  const actions = useOnboardingActions(run.projectId);
  const project = useProjects().data?.find((p) => p.id === run.projectId);
  const [keepHosts, setKeepHosts] = useState(true);
  if (proof === null) return null;
  const proved = run.state === OnboardingState.Proved;
  // A pass uses a proved draft before its commit only when the draft changes no other file.
  const inPassesNow = run.branchChanges.length === 1 && run.branchChanges[0] === PROJECT_FILE_NAME;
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
      {run.branchChanges.length === 0 ? null : <RepoFile run={run} inPassesNow={inPassesNow} />}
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
      <Group justify="space-between" align="center" gap="sm">
        <Box style={{ flex: '1 1 280px', minWidth: 0 }}>
          {actions.commit.error !== null ? (
            <Text size="sm" c="red" role="alert">
              {actions.commit.error.message}
            </Text>
          ) : (
            <Text size="sm" c="dimmed">
              {landingWords(run, project)}
            </Text>
          )}
        </Box>
        <Group gap="sm" wrap="nowrap" style={{ flexShrink: 0 }}>
          {proved ? (
            <Button
              disabled={actions.commit.isPending}
              leftSection={actions.commit.isPending ? <Loader size={14} color="gray" /> : undefined}
              onClick={() => {
                actions.commit.mutate({ keepHosts: run.runHosts.length > 0 ? keepHosts : true });
              }}
            >
              {actions.commit.isPending
                ? project?.delivery === Delivery.PullRequest
                  ? 'Opening a pull request…'
                  : 'Committing…'
                : run.branchChanges.length > 1
                  ? `Commit ${String(run.branchChanges.length)} Files`
                  : 'Commit 10db.json'}
            </Button>
          ) : (
            <>
              <Button
                variant="default"
                loading={actions.start.isPending}
                onClick={() => {
                  actions.start.mutate(false);
                }}
              >
                Set Up Again
              </Button>
              {run.commit !== null && run.commit.url !== null && !run.commit.merged ? (
                <ExternalLink url={run.commit.url} label="View Pull Request" asButton />
              ) : null}
            </>
          )}
        </Group>
      </Group>
    </Stack>
  );
}
