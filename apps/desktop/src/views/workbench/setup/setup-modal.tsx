import type { ProjectDto } from '@10db/contracts';
import { Modal, ScrollArea } from '@mantine/core';
import { WorkbenchSetup } from './workbench-setup';

/**
 * The setup's suggestions over the screen that asked for them, so Cancel or Apply leaves the builder
 * where they were. Its ticks start afresh at each opening.
 */
export function WorkbenchSetupModal({
  project,
  opened,
  onClose,
  returnFocus = false,
}: {
  readonly project: ProjectDto;
  readonly opened: boolean;
  readonly onClose: () => void;
  /** Set where what opened it stays on screen; an opener that may be gone (a menu item) moves focus itself. */
  readonly returnFocus?: boolean;
}) {
  return (
    // Set Up Review Links opens over it.
    <Modal.Stack>
      <Modal
        stackId="workbench-setup"
        opened={opened}
        onClose={onClose}
        title={`Pages in ${project.name}`}
        size="xl"
        returnFocus={returnFocus}
        scrollAreaComponent={ScrollArea.Autosize}
      >
        {opened ? (
          <WorkbenchSetup project={project} onCancel={onClose} onApplied={onClose} />
        ) : null}
      </Modal>
    </Modal.Stack>
  );
}
