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
  useFindingNotDoing,
  useFindingPrinciple,
  useMakeFindingTask,
} from '../../daemon/radar-queries';
import { usePrincipleReplacePreview } from '../../daemon/knowledge-queries';
import { SplitButton } from '../../shell/split-button';
import { PrincipleDialog } from '../knowledge/principle-dialog';
import { placeOf } from '../knowledge/target-select';
import { useOpenSessionNotice } from '../sessions/open-session';
import { useOpenDiscussion } from './report-discussion';
import { readProjects, suggestedProject, targetName } from './finding-projects';
import { NotDoingDialog } from './not-doing-dialog';

type Dialog = 'principle' | 'not-doing' | null;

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
        if (discussed.chatId !== null) (dock ?? open)(discussed.chatId);
      },
    });
  };
  const filled = finding.verdict !== FindingVerdict.Watch;
  const problem = make.isError
    ? `Couldn't make the task: ${make.error.message}`
    : discuss.isError
      ? `Couldn't start the discussion: ${discuss.error.message}`
      : null;
  const close = (): void => {
    notDoing.reset();
    principle.reset();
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
          <Button
            variant="subtle"
            color="gray"
            size="xs"
            onClick={() => {
              setDialog('principle');
            }}
          >
            Keep as Principle
          </Button>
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
          {suggested !== null && others.length > 0 && filled ? (
            <SplitButton
              size="xs"
              onClick={() => {
                makeIn(suggested);
              }}
              loading={make.isPending}
              menuLabel="Make the task in another project"
              menu={<ProjectItems projects={others} onPick={makeIn} />}
            >
              {`Make a Task in ${suggested.name}`}
            </SplitButton>
          ) : suggested !== null && (filled || others.length === 0) ? (
            <Button
              size="xs"
              variant={filled ? 'filled' : 'default'}
              loading={make.isPending}
              onClick={() => {
                makeIn(suggested);
              }}
            >
              Make a Task
            </Button>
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
              <Menu.Dropdown>
                <ProjectItems projects={read} onPick={makeIn} />
              </Menu.Dropdown>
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
            statement: finding.title,
            kind: PrincipleKind.Belief,
            topicKey: topicKeyFrom(finding.title),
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
    </Stack>
  );
}
