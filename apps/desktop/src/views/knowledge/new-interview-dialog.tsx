import type { InterviewCreate, ProjectViewDto } from '@10db/contracts';
import { Button, Stack } from '@mantine/core';
import { useId, useState } from 'react';
import { DictatedTextarea } from '../../conversation/dictated-field';
import { useProjectParts } from '../../daemon/knowledge-queries';
import { FormModal } from '../../shell/form-modal';
import { ALL_RECORDS, partAt } from './knowledge-places';
import { PlaceSelect } from './place-select';

const ABOUT_MAX = 300;

/** Names a subject, a place in the project, or both, to be asked about. */
export function NewInterviewDialog({
  project,
  pending,
  error,
  onSubmit,
  onClose,
}: {
  readonly project: ProjectViewDto;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onSubmit: (about: InterviewCreate) => void;
  readonly onClose: () => void;
}) {
  const formId = useId();
  const tree = useProjectParts(project.id).data;
  const [about, setAbout] = useState('');
  const [place, setPlace] = useState(ALL_RECORDS);
  const part = partAt(place);
  const empty = about.trim() === '' && part === null;
  return (
    <FormModal
      opened
      onClose={onClose}
      title="New Interview"
      size="md"
      error={error}
      note="Writing the questions takes about a minute."
      actions={
        <>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={pending} disabled={empty}>
            Start
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (!empty) onSubmit({ about: about.trim(), parts: part === null ? [] : [part] });
        }}
      >
        <Stack gap="sm">
          <DictatedTextarea
            label="What Should It Ask About?"
            description="A subject or a worry, in your own words."
            placeholder="How we handle someone leaving a team"
            data-autofocus
            autosize
            minRows={2}
            maxLength={ABOUT_MAX}
            value={about}
            onChange={(e) => {
              setAbout(e.currentTarget.value);
            }}
          />
          {tree === undefined ? null : (
            <PlaceSelect
              project={project}
              tree={tree}
              records={[]}
              place={place}
              onPlace={setPlace}
              label="Where"
              placeholder="Anywhere in the project"
            />
          )}
        </Stack>
      </form>
    </FormModal>
  );
}
