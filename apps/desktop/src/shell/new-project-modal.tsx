import type { ProjectDto } from '@10db/contracts';
import { Button } from '@mantine/core';
import { useState } from 'react';
import { useOnboardingActions } from '../daemon/onboarding-queries';
import { useProjectSetup } from '../views/project-setup/project-setup';
import { WorkItOut } from '../views/onboarding/work-it-out';
import { FormModal } from './form-modal';

/** The checklist that follows Create Project: closing it, or Keep Going, leaves the run to the background. */
function Working({
  project,
  onClose,
}: {
  readonly project: ProjectDto;
  readonly onClose: () => void;
}) {
  const actions = useOnboardingActions(project.id);
  const close = () => {
    actions.background.mutate();
    onClose();
  };
  return (
    <FormModal
      opened
      onClose={close}
      title={`Working out ${project.name}'s app`}
      actions={<Button onClick={close}>Close</Button>}
    >
      <WorkItOut projectId={project.id} place="add_project" onBackground={onClose} />
    </FormModal>
  );
}

/**
 * The New Project modal; mounted only while open, so each project starts from an empty form. Create Project
 * finishes at once, and the modal's last step becomes the checklist that works out the project's app.
 */
export function NewProjectModal({
  onClose,
  onCreated,
}: {
  readonly onClose: () => void;
  readonly onCreated: (project: ProjectDto) => void;
}) {
  const [created, setCreated] = useState<ProjectDto | null>(null);
  const setup = useProjectSetup((project) => {
    setCreated(project);
    onCreated(project);
  });
  if (created !== null) return <Working project={created} onClose={onClose} />;
  return (
    <FormModal
      opened
      onClose={onClose}
      title="New Project"
      error={setup.error}
      actions={
        <>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!setup.canSubmit} loading={setup.pending} onClick={setup.submit}>
            Create Project
          </Button>
        </>
      }
    >
      {setup.fields}
    </FormModal>
  );
}
