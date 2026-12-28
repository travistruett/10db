import {
  THUMBNAIL_KINDS,
  TaskLinkKind,
  type TaskAttachmentDto,
  type TaskId,
  type TaskLinkDto,
} from '@10db/contracts';
import { Button, Group, Stack, Text } from '@mantine/core';
import { useRef, useState, type ReactNode } from 'react';
import {
  AttachChip,
  AttachKind,
  attachKind,
  AttachRefusals,
  AttachTarget,
  FileChip,
  sizeText,
  useAttach,
} from '../../attach';
import {
  useAddTaskLink,
  useAttachmentThumbnail,
  useOpenTaskAttachment,
  useRemoveTaskAttachment,
  useRemoveTaskLink,
  useTaskAttachments,
  useTaskLinks,
} from '../../daemon/task-attachment-queries';
import { canChooseFolder } from '../../desktop/choose-folder';
import { pickFilesOrFolders, readPickedFile } from '../../desktop/pick-files';
import { BriefRow } from './brief-row';
import { tooBig, useTaskAttachAdapter } from './task-attach';
import { useFrameSlots } from '../../shell/frame-slots';

// A task's Files: what the builder handed it. A file is copied, so every session reads it at `.10db/attachments/`;
// a folder is linked and read where it is. 10db picks by what it is given, and never asks which. While the drawer
// is open the whole window takes a drop or a paste, and Add Files opens one panel for both.

function AttachedChip({
  taskId,
  file,
  onOpen,
  onRemove,
}: {
  readonly taskId: TaskId;
  readonly file: TaskAttachmentDto;
  readonly onOpen: () => void;
  readonly onRemove: () => void;
}) {
  const thumbnail = useAttachmentThumbnail(taskId, file.id, THUMBNAIL_KINDS.has(file.mediaType));
  return (
    <AttachChip
      name={file.name}
      kind={attachKind(file.mediaType, file.name)}
      note={sizeText(file.size)}
      thumbnail={thumbnail.data ?? null}
      onOpen={onOpen}
      onRemove={onRemove}
    />
  );
}

/** How files get here without the button, said where there are none yet; a phone has nothing to drop. */
const DROP_WORDS = 'Drop or paste them anywhere';
const NO_FILES = 'None yet';

const LINK_KIND = {
  [TaskLinkKind.File]: AttachKind.Other,
  [TaskLinkKind.Folder]: AttachKind.Folder,
  [TaskLinkKind.Gone]: AttachKind.Other,
} as const;

/** A path's last part, as a chip names it. */
const lastPart = (path: string): string => path.split('/').filter(Boolean).at(-1) ?? path;

function LinkedChip({
  link,
  onRemove,
}: {
  readonly link: TaskLinkDto;
  readonly onRemove: () => void;
}) {
  const gone = link.kind === TaskLinkKind.Gone;
  const name = lastPart(link.path);
  return (
    <AttachChip
      name={name}
      kind={link.kind === TaskLinkKind.File ? attachKind('', name) : LINK_KIND[link.kind]}
      note={gone ? `Nothing readable at ${link.path}` : link.path}
      problem={gone}
      onRemove={onRemove}
    />
  );
}

/**
 * A task's files. With a `label` they are drawn under it; without one they are a row of the task's Brief, which
 * takes a drop or a paste while it is closed too.
 */
export function TaskAttachments({
  taskId,
  label,
  onAttached,
}: {
  readonly taskId: TaskId;
  readonly label?: ReactNode;
  /** Told each time a file lands on the task (a card whose answer is the files). */
  readonly onAttached?: () => void;
}) {
  const files = useTaskAttachments(taskId);
  const noFiles = useFrameSlots().listFirst ? NO_FILES : DROP_WORDS;
  const links = useTaskLinks(taskId);
  const adapterFor = useTaskAttachAdapter();
  const attach = useAttach(adapterFor(taskId), onAttached);
  const remove = useRemoveTaskAttachment(taskId);
  const open = useOpenTaskAttachment(taskId);
  const unlink = useRemoveTaskLink(taskId);
  const addLink = useAddTaskLink(taskId);
  const [pickFailure, setPickFailure] = useState<string | null>(null);
  const openPicker = useRef<() => void>(null);
  /** The Mac's panel takes files and folders at once; a browser's takes files, and none gives a folder's path. */
  const add = async (): Promise<void> => {
    if (!canChooseFolder()) {
      openPicker.current?.();
      return;
    }
    setPickFailure(null);
    const refusals: string[] = [];
    const refuse = (failure: unknown): void => {
      refusals.push(failure instanceof Error ? failure.message : String(failure));
    };
    for (const picked of await pickFilesOrFolders().catch((failure: unknown) => {
      refuse(failure);
      return [];
    })) {
      const refusal = picked.folder ? null : tooBig(picked);
      if (refusal !== null) refuse(refusal);
      else if (picked.folder) await addLink.mutateAsync(picked.path).then(undefined, refuse);
      // One that can't be read is named, and the rest of what was picked still arrives.
      else
        await readPickedFile(picked).then((file) => {
          attach.add([file]);
        }, refuse);
    }
    if (refusals.length > 0) setPickFailure(refusals.join('\n'));
  };
  const attached = files.data ?? [];
  const linked = links.data ?? [];
  const failure =
    pickFailure ??
    (remove.error ?? open.error ?? unlink.error ?? files.error ?? links.error)?.message ??
    null;
  const empty = attached.length === 0 && linked.length === 0 && attach.items.length === 0;
  const problems = (
    <>
      <AttachRefusals reasons={attach.refused} onDismiss={attach.dismissRefused} />
      {failure === null ? null : (
        <Text size="xs" c="red" role="alert">
          {failure}
        </Text>
      )}
    </>
  );
  const addButton = (
    <Button
      variant="default"
      size="compact-sm"
      style={{ flex: 'none' }}
      onClick={() => {
        void add();
      }}
    >
      Add Files
    </Button>
  );
  const body = (
    <>
      {empty ? (
        <Text size="sm" c="dimmed">
          {noFiles}
        </Text>
      ) : (
        <Group component="ul" gap="xs" p={0} m={0} aria-label="Attached files">
          {attached.map((file) => (
            <AttachedChip
              key={file.id}
              taskId={taskId}
              file={file}
              onOpen={() => {
                open.mutate(file.id);
              }}
              onRemove={() => {
                remove.mutate(file.id);
              }}
            />
          ))}
          {linked.map((link) => (
            <LinkedChip
              key={link.id}
              link={link}
              onRemove={() => {
                unlink.mutate(link.id);
              }}
            />
          ))}
          {attach.items.map((item) => (
            <FileChip
              key={item.id}
              file={item.file}
              progress={item.progress}
              onRemove={() => {
                attach.remove(item.id);
              }}
            />
          ))}
        </Group>
      )}
      {label === undefined ? null : problems}
      <Group>{addButton}</Group>
    </>
  );
  const names = [
    ...attached.map((file) => file.name),
    ...linked.map((link) => lastPart(link.path)),
    ...attach.items.map((item) => item.file.name),
  ].join(', ');
  return (
    <AttachTarget
      area={{ title: 'Drop Files to Attach', detail: 'Every session of this task can read them.' }}
      inputLabel="Choose files to attach"
      openRef={openPicker}
      onFiles={(dropped) => {
        attach.add(dropped);
      }}
    >
      {label === undefined ? (
        <>
          <BriefRow
            label="Files"
            value={
              empty ? (
                <Text span inherit c="dimmed">
                  {noFiles}
                </Text>
              ) : (
                names
              )
            }
            opening
            aside={empty ? addButton : null}
            testId="task-attachments"
          >
            {empty ? undefined : <Stack gap="sm">{body}</Stack>}
          </BriefRow>
          {problems}
        </>
      ) : (
        <Stack gap="xs" data-testid="task-attachments">
          {label}
          {body}
        </Stack>
      )}
    </AttachTarget>
  );
}
