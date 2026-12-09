import { OnboardingState, type OnboardingRunDto } from '@10db/contracts';
import { Button, Code, Group, Image, SimpleGrid, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import {
  useOnboardingActions,
  useOnboardingFile,
  useOnboardingPicture,
} from '../../daemon/onboarding-queries';
import { CodeSpans } from '../../shell/code-spans';
import { elapsedWords } from './elapsed-words';

/** What the proof worked out, in the order the builder reads it. */
function Facts({ proof }: { readonly proof: NonNullable<OnboardingRunDto['proof']> }) {
  const rows: readonly (readonly [string, string])[] = [
    ['App', proof.worked.app],
    ['Sign-in', proof.worked.signIn],
    ['Copies', proof.worked.copies],
    ['Pages', proof.worked.pages],
    ['Clean-up', proof.worked.cleanUp],
  ];
  return (
    <Stack component="dl" gap="xs" m={0} aria-label="What 10db worked out">
      {rows.map(([label, text]) => (
        <Group key={label} gap="md" align="flex-start" wrap="nowrap">
          <Text component="dt" size="sm" c="dimmed" w={72} style={{ flexShrink: 0 }}>
            {label}
          </Text>
          <Text component="dd" size="sm" m={0}>
            <CodeSpans text={text} />
          </Text>
        </Group>
      ))}
    </Stack>
  );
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
  if (proof === null) return null;
  return (
    <Stack gap="md" data-onboarding-proof>
      <Text size="sm" c="dimmed">
        {`Proved in ${elapsedWords(proof.elapsedMs)}.`}
      </Text>
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
        <Stack gap={4}>
          {picture.data === undefined ? (
            <Text size="sm" c="dimmed">
              {picture.isError ? "The picture couldn't be read." : 'Loading the picture…'}
            </Text>
          ) : (
            <Image
              src={picture.data}
              alt="The app's first page, signed in"
              radius="sm"
              style={{ border: '1px solid var(--mantine-color-default-border)' }}
            />
          )}
          <Text size="xs" c="dimmed">
            {[proof.route, `from copy ${proof.copyName} at ${proof.sha.slice(0, 7)}`]
              .filter((part) => part !== null)
              .join(' · ')}
          </Text>
        </Stack>
        <Facts proof={proof} />
      </SimpleGrid>
      <Group gap="sm">
        <Button
          variant="default"
          onClick={() => {
            setFile(!file);
          }}
        >
          {file ? 'Hide the File' : 'See the File'}
        </Button>
        {run.state === OnboardingState.Proved ? (
          <Button
            loading={actions.commit.isPending}
            onClick={() => {
              actions.commit.mutate();
            }}
          >
            Commit 10db.json
          </Button>
        ) : null}
        {run.state === OnboardingState.Proved ? (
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
        {actions.notNow.isSuccess ? (
          <Text size="xs" c="dimmed">
            Left for later; the start page keeps the review.
          </Text>
        ) : null}
        {actions.commit.error === null ? null : (
          <Text size="xs" c="red" role="alert">
            {actions.commit.error.message}
          </Text>
        )}
        {run.state === OnboardingState.Committed && run.commit !== null ? (
          <Text size="xs" c="dimmed">
            {run.commit.merged
              ? '10db.json is in the project.'
              : run.commit.url === null
                ? '10db.json is committed to your folder.'
                : `10db.json is in a pull request: ${run.commit.url}`}
          </Text>
        ) : null}
        {actions.notNow.error === null ? null : (
          <Text size="xs" c="red" role="alert">
            {actions.notNow.error.message}
          </Text>
        )}
      </Group>
      {file ? <DraftFile run={run} /> : null}
    </Stack>
  );
}
