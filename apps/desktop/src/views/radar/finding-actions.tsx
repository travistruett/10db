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
 * The four ways a finding ends, in one bar laid out as the Inbox's card actions are: Discuss at the left,
 * then Keep as Principle, Not Doing This and Make a Task (filled on Act and Try) at the right. A refusal
 * shows over the bar in the daemon's words.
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
  const where = targetName(run, projects);
  const principleProject = suggested ?? read[0] ?? projects[0];
  const makeIn = (project: ProjectViewDto): void => {
    make.mutate({ id: finding.id, projectId: project.id });
  };
  const discussIn = (project: ProjectViewDto | null): void => {
    discuss.mutate(project?.id ?? null, {
      onSuccess: ({ finding: discussed }) => {
        if (discussed.chatId !== null) open(discussed.chatId);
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
    <Stack gap={6}>
      {problem === null ? null : (
        <Text size="xs" c="red" role="alert" ta="right">
          {problem}
        </Text>
      )}
      {notice}
      <Group
        justify="space-between"
        gap="xs"
        pt="sm"
        style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}
      >
        <Group gap="xs">
          {read.length > 1 ? (
            <Menu position="bottom-start" withinPortal>
              <Menu.Target>
                <Button
                  variant="default"
                  size="sm"
                  loading={discuss.isPending}
                  leftSection={<IconMessages size={16} stroke={1.5} aria-hidden />}
                  rightSection={<IconChevronDown size={14} aria-hidden />}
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
              variant="default"
              size="sm"
              loading={discuss.isPending}
              leftSection={<IconMessages size={16} stroke={1.5} aria-hidden />}
              onClick={() => {
                discussIn(suggested);
              }}
            >
              Discuss
            </Button>
          )}
        </Group>
        <Group gap="xs" justify="flex-end" style={{ flex: '1 1 auto' }}>
          <Button
            variant="default"
            size="sm"
            onClick={() => {
              setDialog('principle');
            }}
          >
            Keep as Principle
          </Button>
          <Button
            variant="default"
            size="sm"
            onClick={() => {
              setDialog('not-doing');
            }}
          >
            Not Doing This
          </Button>
          {suggested !== null && others.length > 0 && filled ? (
            <SplitButton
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
              size="sm"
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
                  size="sm"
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
