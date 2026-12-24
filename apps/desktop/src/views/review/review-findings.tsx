import { findingBody, type Finding, type StepFinding } from '@10db/contracts';
import { Anchor, Code, Group, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import classes from './review-findings.module.css';

/** Severity words that stop the work are red; the rest are advice. */
const BLOCKING = new Set(['BLOCKING', 'BLOCKER', 'CRITICAL', 'HIGH', 'MAJOR']);

/**
 * A reviewer's findings, each with its severity and `file:line`. Their text is agent output: shown as text only.
 * A round that recorded structured findings shows each as Blocking or Not blocking; an older one shows the
 * severity word its notes gave.
 */
export function FindingsList({
  findings,
  structured,
}: {
  readonly findings: readonly Finding[];
  readonly structured?: readonly StepFinding[] | undefined;
}) {
  const listed =
    structured !== undefined && structured.length > 0
      ? structured.map((finding) => ({
          blocking: finding.blocking,
          severity: finding.blocking ? 'Blocking' : 'Not blocking',
          location: finding.location,
          text: finding.text,
        }))
      : findings.map((finding) => ({
          blocking: finding.severity !== null && BLOCKING.has(finding.severity),
          severity: finding.severity === null ? null : sentenceCase(finding.severity),
          location: finding.location,
          text: findingBody(finding),
        }));
  if (listed.length === 0) return null;
  return (
    <Stack gap="sm">
      {listed.map((finding, index) => (
        // The findings of one review never reorder, so the position names one.
        <div
          key={index}
          className={classes['finding']}
          {...(finding.blocking ? { 'data-blocking': true } : {})}
        >
          <Text size="sm">{finding.text}</Text>
          {finding.severity === null && finding.location === null ? null : (
            <Group gap="xs" mt={2} align="baseline">
              {finding.severity === null ? null : (
                <Text size="xs" c={finding.blocking ? 'red' : 'dimmed'}>
                  {finding.severity}
                </Text>
              )}
              {finding.location === null ? null : (
                <Text size="xs" ff="monospace" c="dimmed">
                  {finding.location}
                </Text>
              )}
            </Group>
          )}
        </div>
      ))}
    </Stack>
  );
}

/** An older review's severity word, which its notes shout, in the case the rest of the list is in. */
const sentenceCase = (word: string): string =>
  word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

/** The whole review, behind one click: the findings above are only its headlines. */
export function FullReview({ summary }: { readonly summary: string }) {
  const [shown, setShown] = useState(false);
  return (
    <Stack gap="xs" align="flex-start">
      <Anchor
        component="button"
        type="button"
        size="sm"
        onClick={() => {
          setShown((was) => !was);
        }}
      >
        {shown ? 'Hide the Full Review' : 'Show the Full Review'}
      </Anchor>
      {shown ? (
        <Code block style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', width: '100%' }}>
          {summary}
        </Code>
      ) : null}
    </Stack>
  );
}
