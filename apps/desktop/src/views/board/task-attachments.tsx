import {
  THUMBNAIL_KINDS,
  TaskLinkKind,
  type TaskAttachmentDto,
  type TaskId,
  type TaskLinkDto,
} from '@10db/contracts';
import { Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { IconLink, IconPaperclip } from '@tabler/icons-react';
import { useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import {
  AttachChip,
  AttachKind,
  attachKind,
  AttachRefusals,
  AttachTarget,
  FileChip,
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
import { canChooseFolder, chooseFile, chooseFolder } from '../../desktop/choose-folder';
import { useTaskAttachAdapter } from './task-attach';

// The task drawer's Attachments: the files the builder handed the task (copies every session reads at
// `.10db/attachments/`) and the files and folders linked to it (read in place, never copied). While the
// drawer is open the whole window takes a drop or a paste; Attach Files opens the picker.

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
      listItem
      name={file.name}
      kind={attachKind(file.mediaType, file.name)}
      size={file.size}
      thumbnail={thumbnail.data ?? null}
      onOpen={onOpen}
      onRemove={onRemove}
    />
  );
}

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
      listItem
      name={name}
      kind={link.kind === TaskLinkKind.File ? attachKind('', name) : LINK_KIND[link.kind]}
      note={gone ? `Nothing readable at ${link.path}` : `Linked · ${link.path}`}
      problem={gone}
      onRemove={onRemove}
    />
  );
}

/** Link File or Folder: the native panels in the app on This Mac, and a path field everywhere. */
function LinkField({ taskId }: { readonly taskId: TaskId }) {
  const add = useAddTaskLink(taskId);
  const [path, setPath] = useState('');
  const [opened, setOpened] = useState(false);
  const link = (chosen: string): void => {
    add.mutate(chosen, {
      onSuccess: () => {
        setPath('');
        setOpened(false);
      },
    });
  };
  const choose = (pick: () => Promise<string | null>) => () => {
    void pick().then((chosen) => {
      if (chosen !== null) link(chosen);
    });
  };
  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (path.trim() !== '') link(path.trim());
  };
  if (!opened)
    return (
      <Button
        variant="default"
        size="compact-sm"
        leftSection={<IconLink size={14} stroke={1.5} />}
        onClick={() => {
          setOpened(true);
        }}
      >
        Link File or Folder
      </Button>
    );
  return (
    <Stack gap="xs" w="100%">
      <Text size="xs" c="dimmed">
        A linked file or folder stays where it is. Every session on the task reads what is there
        then, read-only, so link what you keep editing. Not Downloads, Desktop or Documents: macOS
        keeps those from 10db.
      </Text>
      <form onSubmit={submit}>
        {/* Top-aligned, so a refusal under the field doesn't push Link down beside it. */}
        <Group gap="xs" align="flex-start" wrap="nowrap">
          <TextInput
            aria-label="Path to link"
            placeholder="~/specs/build-spec.md"
            size="xs"
            style={{ flex: 1 }}
            value={path}
            error={add.error?.message}
            // Opened by the builder's press, so the field is what they came for.
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            onChange={(event) => {
              add.reset();
              setPath(event.currentTarget.value);
            }}
          />
          <Button type="submit" size="compact-sm" loading={add.isPending}>
            Link
          </Button>
        </Group>
      </form>
      {canChooseFolder() ? (
        <Group gap="xs">
          <Button
            variant="default"
            size="compact-xs"
            onClick={choose(() => chooseFile('Choose a file to link'))}
          >
            Choose File…
          </Button>
          <Button
            variant="default"
            size="compact-xs"
            onClick={choose(() => chooseFolder('Choose a folder to link'))}
          >
            Choose Folder…
          </Button>
        </Group>
      ) : null}
    </Stack>
  );
}

export function TaskAttachments({
  taskId,
  label,
  onAttached,
}: {
  readonly taskId: TaskId;
  readonly label: ReactNode;
  /** Told each time a file lands on the task (a card whose answer is the files). */
  readonly onAttached?: () => void;
}) {
  const files = useTaskAttachments(taskId);
  const links = useTaskLinks(taskId);
  const adapterFor = useTaskAttachAdapter();
  const attach = useAttach(adapterFor(taskId), onAttached);
  const remove = useRemoveTaskAttachment(taskId);
  const open = useOpenTaskAttachment(taskId);
  const unlink = useRemoveTaskLink(taskId);
  const openPicker = useRef<() => void>(null);
  const attached = files.data ?? [];
  const linked = links.data ?? [];
  const failure = remove.error ?? open.error ?? unlink.error ?? files.error ?? links.error;
  const empty = attached.length === 0 && linked.length === 0 && attach.items.length === 0;
  return (
    <AttachTarget
      window="Drop Files to Attach"
      inputLabel="Choose files to attach"
      openRef={openPicker}
      onFiles={(dropped) => {
        attach.add(dropped);
      }}
    >
      <Stack gap="xs" data-testid="task-attachments">
        {label}
        {empty ? (
          <Text size="sm" c="dimmed">
            Drop files anywhere, paste a screenshot, or attach them. Every session on this task
            reads them read-only at .10db/attachments/; they are never committed.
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
                listItem
                file={item.file}
                progress={item.progress}
                onRemove={() => {
                  attach.remove(item.id);
                }}
              />
            ))}
          </Group>
        )}
        <AttachRefusals reasons={attach.refused} onDismiss={attach.dismissRefused} />
        {failure ? (
          <Text size="xs" c="red" role="alert">
            {failure.message}
          </Text>
        ) : null}
        <Group gap="xs" align="flex-start">
          <Button
            variant="default"
            size="compact-sm"
            leftSection={<IconPaperclip size={14} stroke={1.5} />}
            onClick={() => {
              openPicker.current?.();
            }}
          >
            Attach Files
          </Button>
          <LinkField taskId={taskId} />
        </Group>
      </Stack>
    </AttachTarget>
  );
}
