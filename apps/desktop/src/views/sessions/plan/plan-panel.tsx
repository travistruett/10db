import {
  TaskStatus,
  type ShapeId,
  type ShapeProposalDto,
  type ShapeViewDto,
} from '@10db/contracts';
import { ActionIcon, Button, Menu, Modal, Stack, Text, Tooltip } from '@mantine/core';
import { IconArrowBackUp, IconArrowsMaximize, IconFileExport } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { DictationProject } from '../../../conversation/dictated-field';
import { useNamedReach, useTasks } from '../../../daemon/queries';
import { useShapeView } from '../../../daemon/shape-queries';
import { MenuHint } from './menu-hint';
import { PLAN_PANEL_NAME } from './plan-words';
import { ExportButton } from './record/export-button';
import { ProposedPane } from './proposed-pane';
import { RoundAnnouncer } from './round-announcer';
import { UndoAcceptModal } from './undo-modals';
import { ModalActions } from '../../../shell/modal-actions';

export interface PlanPanelProps {
  /** The session's plan; null in a New Plan tab before its first message makes the session. */
  readonly shapeId: ShapeId | null;
  /** Why?: the session scrolls to the messages a row came from and marks them. */
  readonly onWhy: (row: ShapeProposalDto) => void;
  readonly onAskForChanges: (text: string) => void;
  /** Files dropped or picked in the empty panel; without it the panel has no drop zone. */
  readonly onFiles?: (files: File[]) => Promise<void> | void;
  /** The Plan page's own tab, whose page names it: no title and no way to open the page. */
  readonly full?: boolean;
}

/**
 * The session's Plan: its rows beside the conversation, with Accept, an expand button that opens the
 * Plan page (the same rows, then its record), and ⋯ holding the reviews, Export and Undo Accept.
 */
export function PlanPanel({
  shapeId,
  onWhy,
  onAskForChanges,
  onFiles,
  full = false,
}: PlanPanelProps) {
  const query = useShapeView(shapeId);
  const navigate = useNavigate();
  const error = query.isError ? query.error.message : null;
  const view = query.data;
  const [exporting, setExporting] = useState(false);
  const [undoing, setUndoing] = useState(false);
  return (
    <DictationProject value={view?.shape.projectId ?? null}>
      <ProposedPane
        view={view}
        loading={shapeId !== null && query.isLoading}
        error={error}
        titled={!full}
        onWhy={onWhy}
        onAskForChanges={onAskForChanges}
        {...(onFiles === undefined ? {} : { onFiles })}
        expand={
          view === undefined || full ? null : (
            <Tooltip label="Open the full page, with its documents, decisions and reviews">
              <ActionIcon
                variant="subtle"
                color="gray"
                size="input-xs"
                aria-label={`Open ${PLAN_PANEL_NAME} Page`}
                onClick={() => {
                  void navigate({
                    to: '/sessions/record/$shapeId',
                    params: { shapeId: view.shape.id },
                  });
                }}
              >
                <IconArrowsMaximize size={16} stroke={1.5} />
              </ActionIcon>
            </Tooltip>
          )
        }
        planItems={
          view === undefined ? undefined : (
            <PlanItems
              view={view}
              onExport={() => {
                setExporting(true);
              }}
              onUndo={() => {
                setUndoing(true);
              }}
            />
          )
        }
      />
      <RoundAnnouncer view={query.data} />
      {view === undefined ? null : (
        <>
          <UndoAcceptModal
            shapeId={view.shape.id}
            accept={undoing ? view.lastAccept : null}
            onClose={() => {
              setUndoing(false);
            }}
          />
          <ExportModal
            shapeId={view.shape.id}
            opened={exporting}
            onClose={() => {
              setExporting(false);
            }}
          />
        </>
      )}
    </DictationProject>
  );
}

/** The ⋯ menu's Plan section: Export, and Undo Accept, which says why when it is off. */
function PlanItems({
  view,
  onExport,
  onUndo,
}: {
  readonly view: ShapeViewDto;
  readonly onExport: () => void;
  readonly onUndo: () => void;
}) {
  const accept = view.lastAccept;
  // Whether a task of the Accept has a run, from the tasks the Board reads. The daemon refuses on its own,
  // so this is only the hint that disables the item.
  const reach = useNamedReach(view.shape.projectId, accept === null ? [] : accept.taskIds);
  const tasks = useTasks(view.shape.projectId, reach).data;
  const started =
    accept === null
      ? undefined
      : (tasks ?? []).find(
          (t) =>
            accept.taskIds.includes(t.id) &&
            t.status !== TaskStatus.Cancelled &&
            t.workstreamId !== null,
        );
  return (
    <>
      <Menu.Item leftSection={<IconFileExport size={14} stroke={1.5} />} onClick={onExport}>
        Export Plan to Folder
      </Menu.Item>
      <Menu.Item
        leftSection={<IconArrowBackUp size={14} stroke={1.5} />}
        disabled={accept === null || started !== undefined}
        onClick={onUndo}
      >
        {accept === null ? (
          <MenuHint hint="Nothing accepted yet">Undo Accept</MenuHint>
        ) : started === undefined ? (
          'Undo Accept'
        ) : (
          <MenuHint hint={`${started.title} has started; cancel its run first`}>
            Undo Accept
          </MenuHint>
        )}
      </Menu.Item>
    </>
  );
}

function ExportModal({
  shapeId,
  opened,
  onClose,
}: {
  readonly shapeId: ShapeId;
  readonly opened: boolean;
  readonly onClose: () => void;
}) {
  return (
    <Modal opened={opened} onClose={onClose} title="Export Plan" size="sm" centered>
      <Stack gap="md">
        <Text size="sm">
          Saves this plan's documents, decisions, reviews and checks as Markdown files in a folder
          you choose.
        </Text>
        <ModalActions>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <ExportButton shapeId={shapeId} label="Choose Folder" primary />
        </ModalActions>
      </Stack>
    </Modal>
  );
}
