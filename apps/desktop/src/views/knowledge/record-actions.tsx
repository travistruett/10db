import {
  hasTags,
  KnowledgeItemKind,
  KnowledgeScope,
  KnowledgeState,
  NO_TAGS,
  type DecisionItem,
  type KnowledgeItemDto,
  type KnowledgeTags,
  type PrincipleItem,
  type ProjectViewDto,
  type ProposalDto,
  type ProvenanceDto,
} from '@10db/contracts';
import { ActionIcon, Button, Group, Menu } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDots } from '@tabler/icons-react';
import { useState, type ComponentProps, type ReactNode } from 'react';
import {
  useAcceptProposal,
  usePrincipleReplacePreview,
  useCreatePrinciple,
  useRecordDecision,
  useRejectProposal,
  useSupersedeDecision,
  useSupersedePrinciple,
} from '../../daemon/knowledge-queries';
import { DecisionDialog } from './decision-dialog';
import { PrincipleDialog, refusedAsTheSaveWouldBe } from './principle-dialog';
import type { Applies } from './applies-to-field';
import { itemOf } from './provenance-drawer';
import { ReasonDialog } from './reason-dialog';
import { placeOf, recordTarget } from './record-target';
import { RemoveDialog } from './remove-dialog';
import { ControlSize } from '../../shell/control-size';

/** Which dialog a row or a proposal has open. */
const Open = {
  None: 'none',
  Edit: 'edit',
  Remove: 'remove',
  Accept: 'accept',
  Reject: 'reject',
} as const;
type Open = (typeof Open)[keyof typeof Open];

/** A write that names a project (not You) keeps the record in the project the builder is looking at. */
const inProject = (
  target: { readonly scope: KnowledgeScope },
  project: ProjectViewDto,
): { readonly projectId?: ProjectViewDto['id'] } =>
  target.scope === KnowledgeScope.You ? {} : { projectId: project.id };

export function NewDecisionButton({
  project,
  start,
}: {
  readonly project: ProjectViewDto;
  /** Where the new record starts: the part, or every project, that the builder is looking at. */
  readonly start: Applies;
}) {
  const [open, setOpen] = useState(false);
  const record = useRecordDecision(project.id);
  const close = () => {
    record.reset();
    setOpen(false);
  };
  return (
    <>
      <Button
        size={ControlSize.Toolbar}
        onClick={() => {
          setOpen(true);
        }}
      >
        New Decision
      </Button>
      {open ? (
        <DecisionDialog
          project={project}
          title="New Decision"
          start={start}
          submitLabel="Record"
          pending={record.isPending}
          error={record.error?.message ?? null}
          onSubmit={({ target, ...text }) => {
            record.mutate({ ...placeOf(target), ...text }, { onSuccess: close });
          }}
          onClose={close}
        />
      ) : null}
    </>
  );
}

export function NewPrincipleButton({
  project,
  start,
}: {
  readonly project: ProjectViewDto;
  /** Where the new record starts: the part, or every project, that the builder is looking at. */
  readonly start: Applies;
}) {
  const [open, setOpen] = useState(false);
  const create = useCreatePrinciple(project.id);
  const previews = usePrincipleReplacePreview();
  const close = () => {
    create.reset();
    setOpen(false);
  };
  return (
    <>
      <Button
        size={ControlSize.Toolbar}
        onClick={() => {
          setOpen(true);
        }}
      >
        New Principle
      </Button>
      {open ? (
        <PrincipleDialog
          project={project}
          title="New Principle"
          start={start}
          submitLabel="Save"
          pending={create.isPending}
          error={create.error?.message ?? null}
          preview={({ target, ...text }) =>
            previews.create(project.id, { ...placeOf(target), ...text })
          }
          onSubmit={({ target, ...text }) => {
            create.mutate({ ...placeOf(target), ...text }, { onSuccess: close });
          }}
          onClose={close}
        />
      ) : null}
    </>
  );
}

/**
 * A current or superseded record's row “⋯” menu; the record's own words name it, since a list holds many. It
 * leaves the page the moment it closes: a menu that fades out stays mounted for a moment, and the next one
 * opens beside it, so two Remove items can be in the page at once. Edit, offered on the current version,
 * writes a successor and moves this one to Past; Remove is offered on an older version too, where its dialog
 * says which record to remove instead.
 */
function RowActions({
  record,
  reset,
  editDialog,
}: {
  readonly record: ComponentProps<typeof RemoveDialog>['record'];
  /** Clears what the last save said. */
  readonly reset: () => void;
  readonly editDialog: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState<Open>(Open.None);
  const current = record.state === KnowledgeState.Current;
  if (!current && record.state !== KnowledgeState.Superseded) return null;
  const close = () => {
    reset();
    setOpen(Open.None);
  };
  return (
    <>
      <Menu position="bottom-end" transitionProps={{ duration: 0 }}>
        <Menu.Target>
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label={`Actions for "${record.label}"`}
          >
            <IconDots size={16} stroke={1.5} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          {current ? (
            <Menu.Item
              onClick={() => {
                setOpen(Open.Edit);
              }}
            >
              Edit
            </Menu.Item>
          ) : null}
          <Menu.Item
            color="red"
            onClick={() => {
              setOpen(Open.Remove);
            }}
          >
            Remove
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      {open === Open.Edit ? editDialog(close) : null}
      {open === Open.Remove ? <RemoveDialog record={record} onClose={close} /> : null}
    </>
  );
}

export function DecisionActions({
  project,
  decision,
}: {
  readonly project: ProjectViewDto;
  readonly decision: DecisionItem;
}) {
  const supersede = useSupersedeDecision();
  return (
    <RowActions
      record={{
        kind: KnowledgeItemKind.Decision,
        id: decision.id,
        label: decision.question,
        state: decision.state,
      }}
      reset={supersede.reset}
      editDialog={(close) => (
        <DecisionDialog
          project={project}
          title="Edit Decision"
          submitLabel="Save"
          initial={{
            target: recordTarget(decision, project),
            tags: decision.tags,
            question: decision.question,
            choice: decision.choice,
            rationale: decision.rationale,
          }}
          pending={supersede.isPending}
          error={supersede.error?.message ?? null}
          onSubmit={({ target, ...text }) => {
            supersede.mutate(
              {
                id: decision.id,
                input: { ...placeOf(target), ...inProject(target, project), ...text },
              },
              { onSuccess: close },
            );
          }}
          onClose={close}
        />
      )}
    />
  );
}

/** A principle row's menu: Edit's successor keeps the key, and Remove asks why. */
export function PrincipleActions({
  project,
  principle,
}: {
  readonly project: ProjectViewDto;
  readonly principle: PrincipleItem;
}) {
  const supersede = useSupersedePrinciple();
  return (
    <RowActions
      record={{
        kind: KnowledgeItemKind.Principle,
        id: principle.id,
        label: principle.statement,
        state: principle.state,
      }}
      reset={supersede.reset}
      editDialog={(close) => (
        <PrincipleDialog
          project={project}
          title="Edit Principle"
          submitLabel="Save"
          initial={{
            target: recordTarget(principle, project),
            tags: principle.tags,
            statement: principle.statement,
            kind: principle.principleKind,
            topicKey: principle.topicKey,
          }}
          pending={supersede.isPending}
          error={supersede.error?.message ?? null}
          onSubmit={({ target, ...text }) => {
            supersede.mutate(
              {
                id: principle.id,
                input: { ...placeOf(target), ...inProject(target, project), ...text },
              },
              { onSuccess: close },
            );
          }}
          onClose={close}
        />
      )}
    />
  );
}

/** The open record's own menu, for the corner of its drawer; a record the drawer can't read whole has none. */
export const provenanceActions =
  (project: ProjectViewDto) =>
  (provenance: ProvenanceDto): ReactNode => {
    const item = itemOf(provenance);
    if (item === null) return null;
    return item.kind === KnowledgeItemKind.Decision ? (
      <DecisionActions project={project} decision={item} />
    ) : (
      <PrincipleActions project={project} principle={item} />
    );
  };

/**
 * Accept and Reject on a pending principle proposal; either closes its Inbox card. Any other
 * proposal is answered in the Inbox.
 */
export function ProposalActions({
  project,
  proposal,
}: {
  readonly project: ProjectViewDto;
  readonly proposal: ProposalDto;
}) {
  const [open, setOpen] = useState<Open>(Open.None);
  const accept = useAcceptProposal();
  const previews = usePrincipleReplacePreview();
  const reject = useRejectProposal();
  // A proposal may name folders, which the form keeps. One that names nothing opens with the tags of the principle it
  // would replace, or accepting new words for a tagged rule would untag it.
  const [tags, setTags] = useState<KnowledgeTags>(NO_TAGS);
  const [opening, setOpening] = useState(false);
  const principle = proposal.principle;
  if (principle === null) return null;
  const close = () => {
    accept.reset();
    reject.reset();
    setOpen(Open.None);
  };
  const openAccept = async (): Promise<void> => {
    setOpening(true);
    let replaces: KnowledgeItemDto | null = null;
    try {
      replaces = await previews.accept(proposal.id, {});
    } catch (failure) {
      // With the replaced rule unread, accepting with the proposal's tags would untag it.
      if (!refusedAsTheSaveWouldBe(failure)) {
        setOpening(false);
        notifications.show({
          color: 'red',
          title: "Couldn't open the proposal",
          message: 'Its tags could not be checked. Try again.',
        });
        return;
      }
    }
    setOpening(false);
    setTags(hasTags(principle.tags) ? principle.tags : (replaces?.tags ?? principle.tags));
    setOpen(Open.Accept);
  };
  return (
    <Group gap="xs" wrap="nowrap">
      <Button size="xs" loading={opening} onClick={() => void openAccept()}>
        Accept
      </Button>
      <Button
        size="xs"
        variant="default"
        onClick={() => {
          setOpen(Open.Reject);
        }}
      >
        Reject
      </Button>
      {open === Open.Accept ? (
        <PrincipleDialog
          project={project}
          title="Accept Proposal"
          submitLabel="Accept"
          initial={{
            target: recordTarget(principle, project),
            tags,
            statement: principle.statement,
            kind: principle.kind,
            topicKey: principle.topicKey,
          }}
          suggestAtOnce={!hasTags(tags)}
          pending={accept.isPending}
          error={accept.error?.message ?? null}
          preview={({ target, ...text }) =>
            previews.accept(proposal.id, { ...placeOf(target), ...text })
          }
          onSubmit={({ target, ...text }) => {
            accept.mutate(
              { id: proposal.id, input: { ...placeOf(target), ...text } },
              { onSuccess: close },
            );
          }}
          onClose={close}
        />
      ) : null}
      {open === Open.Reject ? (
        <ReasonDialog
          title="Reject Proposal"
          intro={`“${principle.statement}” is not kept as a principle. The proposal leaves the Inbox.`}
          submitLabel="Reject"
          required={false}
          pending={reject.isPending}
          error={reject.error?.message ?? null}
          onSubmit={(note) => {
            reject.mutate(
              { id: proposal.id, input: note === '' ? {} : { note } },
              { onSuccess: close },
            );
          }}
          onClose={close}
        />
      ) : null}
    </Group>
  );
}
