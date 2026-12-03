import {
  FindingVerdict,
  PrincipleKind,
  topicKeyFrom,
  type ProjectViewDto,
  type ResearchFindingDto,
  type ResearchRunDto,
} from '@10db/contracts';
import { Button, Group, Menu, Stack, Text } from '@mantine/core';
import { IconChevronDown, IconMessages } from '@tabler/icons-react';
import { useState } from 'react';
import {
  useDiscussFinding,
  useFindingDecision,
  useFindingNotDoing,
  useFindingPrinciple,
  useMakeFindingTask,
} from '../../daemon/radar-queries';
import { usePrincipleReplacePreview } from '../../daemon/knowledge-queries';
import { SplitButton } from '../../shell/split-button';
import { DecisionDialog } from '../knowledge/decision-dialog';
import { PrincipleDialog } from '../knowledge/principle-dialog';
import { placeOf } from '../knowledge/target-select';
import { useOpenSessionNotice } from '../sessions/open-session';
import { useOpenDiscussion } from './report-discussion';
import { readProjects, suggestedProject, targetName } from './finding-projects';
import { NotDoingDialog } from './not-doing-dialog';

type Dialog = 'principle' | 'decision' | 'not-doing' | null;

const isStatedKind = (kind: PrincipleKind): kind is 'belief' | 'heuristic' =>
  kind === PrincipleKind.Belief || kind === PrincipleKind.Heuristic;

/** A menu of the projects a run read, for a split button's chevron or a button with no suggestion. */
export function ProjectItems({
  projects,
  onPick,
}: {
  readonly projects: readonly ProjectViewDto[];
  readonly onPick: (project: ProjectViewDto) => void;
}) {
  return projects.map((p) => (
    <Menu.Item
      key={p.id}
      onClick={() => {
        onPick(p);
      }}
    >
      {p.name}
    </Menu.Item>
  ));
}

/**
 * The four ways a finding ends, in one row of small buttons in three weights: Discuss and Keep as Principle
 * quiet at the left, Not Now outlined and Make a Task (filled on Act and Try) at the right. A refusal
 * shows over the row in the daemon's words.
 */
export function FindingActions({
  finding,
  run,
  projects,
}: {
  readonly finding: ResearchFindingDto;
  readonly run: ResearchRunDto;
  /** Every active project. */
  readonly projects: readonly ProjectViewDto[];
}) {
  const read = readProjects(run, projects);
  const suggested = suggestedProject(finding, read);
  const others = read.filter((p) => p.id !== suggested?.id);
  const [dialog, setDialog] = useState<Dialog>(null);
  const make = useMakeFindingTask();
  const notDoing = useFindingNotDoing(finding.id);
  const principle = useFindingPrinciple(finding.id);
  const decision = useFindingDecision(finding.id);
  const discuss = useDiscussFinding(finding.id);
  const previews = usePrincipleReplacePreview();
  const { open, notice } = useOpenSessionNotice();
  const dock = useOpenDiscussion();
  const where = targetName(run, projects);
  const principleProject = suggested ?? read[0] ?? projects[0];
  const makeIn = (project: ProjectViewDto): void => {
    make.mutate({ id: finding.id, projectId: project.id });
  };
  const discussIn = (project: ProjectViewDto | null): void => {
    discuss.mutate(project?.id ?? null, {
      onSuccess: ({ finding: discussed }) => {
        if (discussed.chatId === null) return;
        if (dock === null) open(discussed.chatId);
        else dock(discussed.chatId, 'finding');
      },
    });
  };
  const filled = finding.verdict !== FindingVerdict.Watch;
  // A suggested project takes the button itself when the finding is worth a task or no other project could.
  const primary = suggested !== null && (filled || others.length === 0) ? suggested : null;
  const taskProjects = primary === null ? read : filled ? others : [];
  const proposed = finding.proposedPrinciple !== null || finding.proposedDecision !== null;
  const menu =
    taskProjects.length === 0 && !proposed ? null : (
      <>
        {taskProjects.length === 0 ? null : (
          <>
            {primary === null && !proposed ? null : <Menu.Label>Make the task in</Menu.Label>}
            <ProjectItems projects={taskProjects} onPick={makeIn} />
          </>
        )}
        {proposed && taskProjects.length > 0 ? <Menu.Divider /> : null}
        {finding.proposedPrinciple === null ? null : (
          <Menu.Item
            onClick={() => {
              setDialog('principle');
            }}
          >
            Keep as Principle
          </Menu.Item>
        )}
        {finding.proposedDecision === null ? null : (
          <Menu.Item
            onClick={() => {
              setDialog('decision');
            }}
          >
            Record a Decision
          </Menu.Item>
        )}
      </>
    );
  const problem = make.isError
    ? `Couldn't make the task: ${make.error.message}`
    : discuss.isError
      ? `Couldn't start the discussion: ${discuss.error.message}`
      : null;
  const close = (): void => {
    notDoing.reset();
    principle.reset();
    decision.reset();
    setDialog(null);
  };
  return (
    // The drawer's bottom bar sets its actions at its right: this row takes the bar's width, so Discuss sits left.
    <Stack gap={6} style={{ flex: 1 }}>
      {problem === null ? null : (
        <Text size="xs" c="red" role="alert" ta="right">
          {problem}
        </Text>
      )}
      {notice}
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <Group gap={4} wrap="nowrap">
          {read.length > 1 ? (
            <Menu position="bottom-start" withinPortal>
              <Menu.Target>
                <Button
                  variant="subtle"
                  color="gray"
                  size="xs"
                  loading={discuss.isPending}
                  leftSection={<IconMessages size={14} stroke={1.5} aria-hidden />}
                  rightSection={<IconChevronDown size={12} aria-hidden />}
                >
                  Discuss
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <ProjectItems
                  projects={suggested === null ? read : [suggested, ...others]}
                  onPick={discussIn}
                />
              </Menu.Dropdown>
            </Menu>
          ) : (
            <Button
              variant="subtle"
              color="gray"
              size="xs"
              loading={discuss.isPending}
              leftSection={<IconMessages size={14} stroke={1.5} aria-hidden />}
              onClick={() => {
                discussIn(suggested);
              }}
            >
              Discuss
            </Button>
          )}
        </Group>
        <Group gap="xs" justify="flex-end" wrap="nowrap">
          <Button
            variant="default"
            size="xs"
            onClick={() => {
              setDialog('not-doing');
            }}
          >
            Not Now
          </Button>
          {primary !== null ? (
            menu === null ? (
              <Button
                size="xs"
                variant={filled ? 'filled' : 'default'}
                loading={make.isPending}
                onClick={() => {
                  makeIn(primary);
                }}
              >
                Make a Task
              </Button>
            ) : (
              <SplitButton
                size="xs"
                onClick={() => {
                  makeIn(primary);
                }}
                loading={make.isPending}
                menuLabel="More ways to act on this finding"
                menu={menu}
              >
                {filled && others.length > 0 ? `Make a Task in ${primary.name}` : 'Make a Task'}
              </SplitButton>
            )
          ) : (
            <Menu position="bottom-end" withinPortal>
              <Menu.Target>
                <Button
                  size="xs"
                  variant={filled ? 'filled' : 'default'}
                  loading={make.isPending}
                  rightSection={<IconChevronDown size={14} aria-hidden />}
                >
                  Make a Task
                </Button>
              </Menu.Target>
              <Menu.Dropdown>{menu}</Menu.Dropdown>
            </Menu>
          )}
        </Group>
      </Group>
      {dialog === 'not-doing' ? (
        <NotDoingDialog
          title={finding.title}
          scopeLine={`Saved as a decision for ${where}.`}
          pending={notDoing.isPending}
          error={notDoing.error?.message ?? null}
          onSubmit={(body) => {
            notDoing.mutate(body, { onSuccess: close });
          }}
          onClose={close}
        />
      ) : null}
      {dialog === 'principle' && principleProject !== undefined ? (
        <PrincipleDialog
          project={principleProject}
          title="Keep as Principle"
          submitLabel="Save Principle"
          initial={{
            target: run.target,
            statement: finding.proposedPrinciple ?? finding.title,
            kind: PrincipleKind.Belief,
            topicKey: topicKeyFrom(finding.proposedPrinciple ?? finding.title),
          }}
          fixedTarget={`Saved as a principle for ${where}.`}
          kinds={[PrincipleKind.Belief, PrincipleKind.Heuristic]}
          pending={principle.isPending}
          error={principle.error?.message ?? null}
          preview={({ target, ...text }) =>
            // The write derives the key from the statement as edited, so the dry run does too.
            previews.create(principleProject.id, {
              ...placeOf(target),
              ...text,
              topicKey: topicKeyFrom(text.statement),
            })
          }
          onSubmit={({ kind, statement }) => {
            if (isStatedKind(kind)) principle.mutate({ kind, statement }, { onSuccess: close });
          }}
          onClose={close}
        />
      ) : null}
      {dialog === 'decision' &&
      finding.proposedDecision !== null &&
      principleProject !== undefined ? (
        <DecisionDialog
          project={principleProject}
          title="Record a Decision"
          submitLabel="Record Decision"
          initial={{
            target: run.target,
            question: finding.proposedDecision.question,
            choice: finding.proposedDecision.choice,
            rationale: `From a Radar finding: ${finding.title}`,
          }}
          fixedTarget={`Saved as a decision for ${where}.`}
          pending={decision.isPending}
          error={decision.error?.message ?? null}
          onSubmit={({ question, choice, rationale }) => {
            decision.mutate({ question, choice, rationale }, { onSuccess: close });
          }}
          onClose={close}
        />
      ) : null}
    </Stack>
  );
}
