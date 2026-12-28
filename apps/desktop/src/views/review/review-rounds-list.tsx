import {
  parseFindings,
  ROLE_LABEL,
  reviewRounds,
  Verdict,
  type ReviewRound,
  type WorkstreamStep,
} from '@10db/contracts';
import { Anchor, Group, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { RelativeTime } from '../factory/relative-time';
import { ROLES } from '../settings/role-labels';
import { FindingsList, FullReview } from './review-findings';
import classes from './review-findings.module.css';

/** How a review round came out, in the words and color the list and the drawer's latest-review line share. */
export function roundVerdict(
  steps: readonly WorkstreamStep[],
  round: ReviewRound,
): { readonly label: string; readonly color: 'green' | 'orange' | 'red' } {
  if (round.result.verdict !== Verdict.Reject) return { label: 'Approved', color: 'green' };
  if (round.result.followUps !== undefined)
    return {
      label: round.result.followUps.length > 0 ? 'Filed as follow-ups' : 'Left as notes',
      color: 'orange',
    };
  // The step's latest result is the rejection that used up the limit; its work shipped with it open.
  const step = steps[round.stepIndex];
  const shippedAtLimit = step?.shippedAtLimit !== undefined && step.result === round.result;
  return shippedAtLimit
    ? { label: 'Open at the limit', color: 'orange' }
    : { label: 'Sent back', color: 'red' };
}

/** Who gave a round's verdict: the reviewer's name, else its role. */
export function roundReviewer(round: ReviewRound): string {
  return round.personaName || ROLE_LABEL[round.role];
}

/** The phase a round's verdict belongs to, so a reviewer's result is never read as the build's. */
export function roundPhase(round: ReviewRound): string {
  return ROLES.find((r) => r.role === round.role)?.label ?? ROLE_LABEL[round.role];
}

/** The last verdict the task's review steps gave with its findings, and the earlier ones once asked for. */
export function ReviewRoundsList({ steps }: { readonly steps: readonly WorkstreamStep[] }) {
  const rounds = reviewRounds(steps);
  const [all, setAll] = useState(false);
  if (rounds.length === 0) return null;
  const earlier = rounds.length - 1;
  return (
    <Stack gap="md">
      {(all ? rounds : rounds.slice(0, 1)).map((round) => {
        const verdict = roundVerdict(steps, round);
        return (
          <Stack
            key={`${String(round.stepIndex)}:${round.result.at}:${round.result.sessionId}`}
            gap="sm"
            className={classes['round']}
            data-testid="review-round"
          >
            <Group justify="space-between" wrap="nowrap">
              <Group gap="xs" wrap="nowrap" align="baseline" miw={0}>
                <Text size="sm" fw={500} c={verdict.color} style={{ flex: 'none' }}>
                  {verdict.label}
                </Text>
                <Text size="sm" truncate>
                  {roundReviewer(round)}
                </Text>
                <Text size="xs" c="dimmed" data-testid="review-phase" style={{ flex: 'none' }}>
                  {roundPhase(round)}
                </Text>
              </Group>
              <RelativeTime at={round.result.at} />
            </Group>
            <FindingsList
              findings={parseFindings(round.result.summary)}
              structured={round.result.findings}
            />
            <FullReview summary={round.result.summary} />
          </Stack>
        );
      })}
      {all || earlier === 0 ? null : (
        <Anchor
          component="button"
          type="button"
          size="sm"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            setAll(true);
          }}
        >
          {`Show ${String(earlier)} Earlier ${earlier === 1 ? 'Round' : 'Rounds'}`}
        </Anchor>
      )}
    </Stack>
  );
}
