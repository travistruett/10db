import {
  FindingVerdict,
  NO_TAGS,
  PrincipleKind,
  topicKeyFrom,
  type ProjectViewDto,
  type ResearchFindingDto,
  type ResearchRunDto,
} from '@10db/contracts';
import { Button, Group, Menu, Stack, Text } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { DictationProject } from '../../conversation/dictated-field';
import {
  useFindingDecision,
  useFindingNotDoing,
  useFindingPrinciple,
  useMakeFindingTask,
} from '../../daemon/radar-queries';
import { usePrincipleReplacePreview } from '../../daemon/knowledge-queries';
import { SplitButton } from '../../shell/split-button';
import { DecisionDialog } from '../knowledge/decision-dialog';
import { PrincipleDialog } from '../knowledge/principle-dialog';
import { placeOf } from '../knowledge/record-target';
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
 * The ways a finding ends, in one row of small buttons: Not Now outlined and Make a Task (filled on Act and Try),
 * with Keep as Principle in the task menu, under the ask box. A refusal
 * shows over the row in the daemon's words.
 */
export function FindingActions({
  finding,
  run,
  projects,
  ask,
}: {
  readonly finding: ResearchFindingDto;
  readonly run: ResearchRunDto;
  /** Every active project. */
  readonly projects: readonly ProjectViewDto[];
  /** The ask box (the finding's discussion) over the buttons. */
  readonly ask?: ReactNode;
}) {
  const read = readProjects(run, projects);
  const suggested = suggestedProject(finding, read);
  const others = read.filter((p) => p.id !== suggested?.id);
  const [dialog, setDialog] = useState<Dialog>(null);
  const make = useMakeFindingTask();
  const notDoing = useFindingNotDoing(finding.id);
  const principle = useFindingPrinciple(finding.id);
  const decision = useFindingDecision(finding.id);
  const previews = usePrincipleReplacePreview();
  const where = targetName(run, projects);
  const principleProject = suggested ?? read[0] ?? projects[0];
  const makeIn = (project: ProjectViewDto): void => {
    make.mutate({ id: finding.id, projectId: project.id });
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
  const problem = make.isError ? `Couldn't make the task: ${make.error.message}` : null;
  const close = (): void => {
    notDoing.reset();
    principle.reset();
    decision.reset();
    setDialog(null);
  };
  return (
    // The drawer's bottom bar sets its actions at its right: this column takes the bar's width, with the ask box over the buttons.
    <Stack gap={6} style={{ flex: 1 }}>
      {problem === null ? null : (
        <Text size="xs" c="red" role="alert" ta="right">
          {problem}
        </Text>
      )}
      {ask}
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
      <DictationProject value={principleProject?.id ?? null}>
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
              tags: NO_TAGS,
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
              tags: NO_TAGS,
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
      </DictationProject>
    </Stack>
  );
}
