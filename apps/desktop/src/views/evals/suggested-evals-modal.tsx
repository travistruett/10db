import {
  EvalCheckKind,
  EvalEvidenceKind,
  type EvalProposal,
  type ProjectId,
} from '@10db/contracts';
import { Anchor, Button, Group, Skeleton, Stack, Text } from '@mantine/core';
import { IconBug, IconCode, IconGitCommit } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useEvalProposals } from '../../daemon/eval-suggest-queries';
import { FormModal } from '../../shell/form-modal';
import { EVIDENCE_LABEL } from './new-eval-draft';

const EVIDENCE_ICON = {
  [EvalEvidenceKind.Gap]: IconCode,
  [EvalEvidenceKind.Fix]: IconGitCommit,
  [EvalEvidenceKind.Bug]: IconBug,
} as const satisfies Record<EvalEvidenceKind, typeof IconCode>;

const CHECKED_BY = {
  [EvalCheckKind.Rule]: 'checked by a rule',
  [EvalCheckKind.Judge]: 'checked by an AI judge',
  [EvalCheckKind.Review]: 'you check the results',
} as const satisfies Record<EvalCheckKind, string>;

/** A bordered block of the list, the shape a suggestion and its placeholder share. */
function Block({ children }: { readonly children: ReactNode }) {
  return (
    <Stack
      gap={10}
      p="md"
      style={{
        border: '1px solid var(--mantine-color-default-border)',
        borderRadius: 'var(--mantine-radius-md)',
      }}
    >
      {children}
    </Stack>
  );
}

function Suggestion({
  proposal,
  onUse,
}: {
  readonly proposal: EvalProposal;
  readonly onUse: () => void;
}) {
  const drafted = [
    ...(proposal.cases.length === 0
      ? []
      : [
          `${String(proposal.cases.length)} ${proposal.cases.length === 1 ? 'example' : 'examples'} drafted`,
        ]),
    CHECKED_BY[proposal.check],
  ];
  return (
    <Block>
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="md">
        <Stack gap={4}>
          <Text size="sm" fw={600} c="var(--mantine-color-bright)">
            {proposal.name}
          </Text>
          <Text size="sm">{proposal.behavior}</Text>
        </Stack>
        <Button
          size="xs"
          variant="default"
          aria-label={`Use ${proposal.name}`}
          style={{ flex: 'none' }}
          onClick={onUse}
        >
          Use This
        </Button>
      </Group>
      <Stack gap={4}>
        {proposal.evidence.map((e) => {
          const Icon = EVIDENCE_ICON[e.kind];
          return (
            <Group key={`${e.kind}${e.ref}`} gap={8} wrap="nowrap" align="flex-start">
              <Icon
                size={14}
                stroke={1.5}
                aria-hidden
                style={{ flex: 'none', marginTop: 2, color: 'var(--mantine-color-dimmed)' }}
              />
              <Text size="xs" c="dimmed" lineClamp={2} title={`${e.text} (${e.ref})`}>
                {`${EVIDENCE_LABEL[e.kind]}: ${e.text}`}
                {/* A task's id means nothing to a reader; a path or a commit can be looked up. */}
                {e.kind === EvalEvidenceKind.Bug ? '' : ` (${e.ref})`}
              </Text>
            </Group>
          );
        })}
        <Text size="xs" c="dimmed" pl={22}>
          {drafted.join(' · ')}
        </Text>
      </Stack>
    </Block>
  );
}

function Looking() {
  return (
    <Stack gap="sm" role="status" aria-label="Looking for evals worth writing">
      <Text size="sm" c="dimmed">
        Reading your model calls, past fixes and open bugs. This takes a minute or so; you can close
        this and come back.
      </Text>
      {[0, 1, 2].map((i) => (
        <Block key={i}>
          <Skeleton height={12} width={`${String(30 + i * 8)}%`} />
          <Skeleton height={10} width={`${String(88 - i * 6)}%`} />
          <Skeleton height={10} width="55%" />
        </Block>
      ))}
    </Stack>
  );
}

/**
 * Suggest Evals: what the project is missing, each with the evidence it rests on in the project's own words. Use
 * This opens New Eval filled in. Nothing is kept or filed until the builder does.
 */
export function SuggestedEvalsModal({
  projectId,
  opened,
  used,
  notRun,
  onClose,
  onUse,
  onShowNotRun,
}: {
  readonly projectId: ProjectId;
  readonly opened: boolean;
  /** The names of the suggestions already filed as tasks, left out. */
  readonly used: ReadonlySet<string>;
  /** How many evals the project has and has never run. */
  readonly notRun: number;
  readonly onClose: () => void;
  readonly onUse: (proposal: EvalProposal) => void;
  readonly onShowNotRun: () => void;
}) {
  const query = useEvalProposals(projectId, opened);
  const result = query.data;
  const proposals =
    result?.ok === true && result.answer.kind === 'evals'
      ? result.answer.evals.filter((p) => !used.has(p.name))
      : [];
  const failure = query.error?.message ?? (result?.ok === false ? result.message : null);
  const body = (() => {
    if (query.isFetching) return <Looking />;
    if (failure !== null)
      return (
        <Text size="sm" c="dimmed">
          {failure}
        </Text>
      );
    if (proposals.length === 0)
      return (
        <Text size="sm" c="dimmed">
          Nothing stands out. No model call is missing an eval, and no past fix or open bug points
          at one.
        </Text>
      );
    return proposals.map((proposal) => (
      <Suggestion
        key={proposal.name}
        proposal={proposal}
        onUse={() => {
          onUse(proposal);
        }}
      />
    ));
  })();
  return (
    <FormModal
      opened={opened}
      onClose={onClose}
      title="Suggested Evals"
      size={680}
      actions={
        <>
          <Button
            variant="default"
            loading={query.isFetching}
            onClick={() => {
              void query.refetch();
            }}
          >
            {failure === null ? 'Look Again' : 'Try Again'}
          </Button>
          <Button onClick={onClose}>Done</Button>
        </>
      }
    >
      <Stack gap="sm">
        {body}
        {notRun === 0 || query.isFetching ? null : (
          <Text size="xs" c="dimmed">
            {`You also have ${String(notRun)} ${notRun === 1 ? 'eval that has' : 'evals that have'} never run. `}
            <Anchor component="button" type="button" size="xs" onClick={onShowNotRun}>
              {notRun === 1 ? 'Show it' : 'Show them'}
            </Anchor>
          </Text>
        )}
      </Stack>
    </FormModal>
  );
}
