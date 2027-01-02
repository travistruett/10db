import {
  hasTags,
  KnowledgeState,
  PrincipleKind,
  WorkStage,
  type PrincipleItem,
  type PrincipleReach,
} from '@10db/contracts';
import { Group, Text } from '@mantine/core';
import { useKnowledgeReach } from '../../daemon/knowledge-queries';
import { useProjects } from '../../daemon/queries';

/** Under this share, a rule for all work is being crowded out of the briefings. */
const LOW_SHARE = 0.25;

/** Whether 10db ever puts a principle in a run's briefing: background is only looked up. */
const isForRuns = ({ principleKind, tags }: PrincipleItem): boolean =>
  principleKind !== PrincipleKind.Belief &&
  (tags.stages.length === 0 || tags.stages.some((stage) => stage !== WorkStage.OutsideTasks));

const shareText = ({ runs, reached }: PrincipleReach): string => {
  const share = Math.round((reached / runs) * 100);
  // A few of many is not none, and all but a few is not all.
  if (share === 0 && reached > 0) return '<1%';
  return share === 100 && reached < runs ? '99%' : `${String(share)}%`;
};

const Words = ({ children }: { readonly children: string }) => (
  <Text size="xs" c="dimmed">
    {children}
  </Text>
);

/** How often a principle of every project got into each project's runs, the share in yellow where it rarely does. */
export function ReachCell({ principle }: { readonly principle: PrincipleItem }) {
  const { data: reach, isError } = useKnowledgeReach();
  const projects = useProjects().data;
  // Only current principles are counted, so a past one's missing count says nothing of the runs it was in.
  if (principle.state !== KnowledgeState.Current) return <Words>No longer sent</Words>;
  if (!isForRuns(principle)) return <Words>Not sent to runs</Words>;
  if (isError) return <Words>Could not be counted</Words>;
  if (reach === undefined || projects === undefined) return null;
  const counted = reach.principles.find(({ id }) => id === principle.id)?.projects ?? [];
  const shown = projects.flatMap(({ id, name }) => {
    const of = counted.find(({ projectId }) => projectId === id);
    return of === undefined || of.runs === 0 ? [] : [{ ...of, name }];
  });
  if (shown.length === 0) return <Words>No runs since it was recorded</Words>;
  return (
    <Group gap="xs" style={{ rowGap: 2 }}>
      {shown.map((of) => (
        <Text
          key={of.projectId}
          size="xs"
          c="dimmed"
          title={`${of.name}: ${String(of.reached)} of ${String(of.runs)} runs`}
        >
          {of.name}{' '}
          <Text
            span
            inherit
            fw={600}
            c={of.reached / of.runs < LOW_SHARE && !hasTags(principle.tags) ? 'yellow' : 'bright'}
          >
            {shareText(of)}
          </Text>
        </Text>
      ))}
    </Group>
  );
}
