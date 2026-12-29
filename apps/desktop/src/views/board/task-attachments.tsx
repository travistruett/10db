import {
  THUMBNAIL_KINDS,
  TaskLinkKind,
  type TaskAttachmentDto,
  type TaskId,
  type TaskLinkDto,
} from '@10db/contracts';
import { Button, Group, Stack, Text } from '@mantine/core';
import { IconPaperclip, IconPlus } from '@tabler/icons-react';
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
import { tooBig, useTaskAttachAdapter } from './task-attach';
import { EmptyState } from '../../shell/empty-state';
import { useFrameSlots } from '../../shell/frame-slots';

// A task's Files: what the builder handed it. A file is copied, so every session reads it at `.10db/attachments/`;
// a folder is linked and read where it is. 10db picks by what it is given, and never asks which. While they can be
// added the whole window takes a drop or a paste, and Add Files opens one panel for both.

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

/** What a drop over the window says it will do. */
const DROP_AREA = {
  title: 'Drop Files to Attach',
  detail: 'Every session of this task can read them.',
};
const PICKER_LABEL = 'Choose files to attach';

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

/** What a task holds and is being sent, as chips, with the ways to add to it and what went wrong. */
function useTaskFiles(taskId: TaskId, onAttached?: () => void) {
  const files = useTaskAttachments(taskId);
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
  const chips = (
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
  );
  const pick = (): void => {
    void add();
  };
  return { empty, chips, problems, pick, openPicker, take: attach.add };
}

/** Adds to files that are there already, or to a card with little room. */
function AddFiles({ onClick }: { readonly onClick: () => void }) {
  return (
    <Group>
      <Button variant="default" size="compact-sm" onClick={onClick}>
        Add Files
      </Button>
    </Group>
  );
}

/** A task's files under a heading of the caller's, for a card whose answer is the files. */
export function TaskAttachments({
  taskId,
  label,
  onAttached,
}: {
  readonly taskId: TaskId;
  readonly label: ReactNode;
  /** Told each time a file lands on the task. */
  readonly onAttached: () => void;
}) {
  const files = useTaskFiles(taskId, onAttached);
  const phone = useFrameSlots().listFirst;
  return (
    <AttachTarget
      area={DROP_AREA}
      inputLabel={PICKER_LABEL}
      openRef={files.openPicker}
      onFiles={files.take}
    >
      <Stack gap="xs" data-testid="task-attachments">
        {label}
        {files.empty ? (
          <Text size="sm" c="dimmed">
            {phone ? 'None yet' : 'Drop or paste them anywhere'}
          </Text>
        ) : (
          files.chips
        )}
        {files.problems}
        <AddFiles onClick={files.pick} />
      </Stack>
    </AttachTarget>
  );
}

/**
 * The Files tab of a task's drawer. It takes a drop or a paste while another tab is shown too, and says so through
 * `onGiven`, so the drawer can turn to where the files are arriving.
 */
export function TaskFiles({
  taskId,
  shown,
  onGiven,
}: {
  readonly taskId: TaskId;
  readonly shown: boolean;
  readonly onGiven: () => void;
}) {
  const files = useTaskFiles(taskId);
  // A phone has nothing to drop.
  const phone = useFrameSlots().listFirst;
  return (
    <AttachTarget
      area={DROP_AREA}
      inputLabel={PICKER_LABEL}
      openRef={files.openPicker}
      onFiles={(given) => {
        onGiven();
        files.take(given);
      }}
    >
      {shown ? (
        <Stack gap="md" data-testid="task-attachments">
          {files.empty ? (
            <EmptyState
              icon={IconPaperclip}
              title="No files yet"
              action={{ label: 'Add Files', icon: IconPlus, onClick: files.pick }}
            >
              {phone
                ? 'Every session of this task can read what you add.'
                : 'Drop or paste them anywhere here. Every session of this task can read them.'}
            </EmptyState>
          ) : (
            <>
              {files.chips}
              <AddFiles onClick={files.pick} />
            </>
          )}
          {files.problems}
        </Stack>
      ) : (
        files.problems
      )}
    </AttachTarget>
  );
}
