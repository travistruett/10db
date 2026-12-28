import {
  THUMBNAIL_KINDS,
  TaskLinkKind,
  type TaskAttachmentDto,
  type TaskId,
  type TaskLinkDto,
} from '@10db/contracts';
import { Button, Group, Menu, Stack, Text, TextInput } from '@mantine/core';
import { IconChevronDown, IconPlus } from '@tabler/icons-react';
import { useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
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
import { canChooseFolder, chooseFile, chooseFolder } from '../../desktop/choose-folder';
import { BriefRow } from './brief-row';
import { useTaskAttachAdapter } from './task-attach';

// The task drawer's Attachments: the files the builder handed the task (copies every session reads at
// `.10db/attachments/`) and the files and folders linked to it (read in place, never copied). While the
// drawer is open the whole window takes a drop or a paste; Add offers a copy or a link.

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
      note={`Copy · ${sizeText(file.size)}`}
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
      note={gone ? `Nothing readable at ${link.path}` : `Link · ${link.path}`}
      problem={gone}
      onRemove={onRemove}
    />
  );
}

/** A path with its `//`, `.` and `..` parts collapsed, as the daemon reads it (it normalizes before checking). */
function collapsed(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return `${path.startsWith('/') ? '/' : ''}${parts.join('/')}`;
}

const PROTECTED_PATH = /^(~|\/Users\/[^/]+)\/(Downloads|Desktop|Documents)(\/|$)/i;

/**
 * Whether a refusal was for a path under a folder macOS keeps from the daemon, so a copy can be offered. The
 * path is read as the builder spelled it (`~/Downloads/spec.md`), and the daemon's refusal must be that one,
 * not a glob or another home's, which it words differently.
 */
function refusedAsProtected(path: string, refusal: string): boolean {
  return PROTECTED_PATH.test(collapsed(path)) && refusal.includes('macOS keeps');
}

/** The path field Type a Path reveals. A refusal is shown by the section, which also offers a copy instead. */
function LinkPathField({
  path,
  onPath,
  onLink,
  onClose,
  pending,
  failed,
}: {
  readonly path: string;
  readonly onPath: (path: string) => void;
  readonly onLink: (path: string) => void;
  readonly onClose: () => void;
  readonly pending: boolean;
  readonly failed: boolean;
}) {
  return (
    <form
      onSubmit={(event: SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (path.trim() !== '') onLink(path.trim());
      }}
    >
      <Group gap="xs" wrap="nowrap">
        <TextInput
          aria-label="Path to link"
          placeholder="~/specs/build-spec.md"
          size="xs"
          style={{ flex: 1 }}
          value={path}
          error={failed}
          // Opened by the builder's press, so the field is what they came for.
          // oxlint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          onChange={(event) => {
            onPath(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              onClose();
            }
          }}
        />
        <Button type="submit" size="compact-sm" loading={pending}>
          Link
        </Button>
        <Button variant="default" size="compact-sm" onClick={onClose}>
          Cancel
        </Button>
      </Group>
    </form>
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
  const links = useTaskLinks(taskId);
  const adapterFor = useTaskAttachAdapter();
  const attach = useAttach(adapterFor(taskId), onAttached);
  const remove = useRemoveTaskAttachment(taskId);
  const open = useOpenTaskAttachment(taskId);
  const unlink = useRemoveTaskLink(taskId);
  const addLink = useAddTaskLink(taskId);
  const [path, setPath] = useState('');
  const [typing, setTyping] = useState(false);
  // The path the last link was tried with, so a refusal for a protected folder can offer a copy instead.
  const [tried, setTried] = useState('');
  const link = (chosen: string): void => {
    setTried(chosen);
    addLink.mutate(chosen, {
      onSuccess: () => {
        setPath('');
        setTyping(false);
      },
    });
  };
  const choose = (pick: () => Promise<string | null>) => () => {
    void pick().then((chosen) => {
      if (chosen !== null) link(chosen);
    });
  };
  const native = canChooseFolder();
  const closePath = (): void => {
    addLink.reset();
    setPath('');
    setTried('');
    setTyping(false);
  };
  const openPicker = useRef<() => void>(null);
  const attached = files.data ?? [];
  const linked = links.data ?? [];
  const failure =
    addLink.error ?? remove.error ?? open.error ?? unlink.error ?? files.error ?? links.error;
  const empty = attached.length === 0 && linked.length === 0 && attach.items.length === 0;
  const problems = (
    <>
      <AttachRefusals reasons={attach.refused} onDismiss={attach.dismissRefused} />
      {failure ? (
        <Group gap="xs" align="center">
          <Text size="xs" c="red" role="alert">
            {failure.message}
          </Text>
          {failure === addLink.error && refusedAsProtected(tried, failure.message) ? (
            <Button
              variant="default"
              size="compact-xs"
              onClick={() => {
                closePath();
                openPicker.current?.();
              }}
            >
              Attach a Copy Instead
            </Button>
          ) : null}
        </Group>
      ) : null}
    </>
  );
  const body = (
    <>
      <Text size="sm" c="dimmed">
        {empty ? 'Drop files anywhere, paste a screenshot, or add one. ' : ''}A copy is uploaded; a
        link is read where it is, read-only, and never committed.
      </Text>
      {empty ? null : (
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
      {label === undefined ? null : problems}
      {typing ? (
        <LinkPathField
          path={path}
          onPath={(next) => {
            addLink.reset();
            setPath(next);
          }}
          onLink={link}
          onClose={closePath}
          pending={addLink.isPending}
          failed={addLink.isError}
        />
      ) : null}
      <Group gap="xs">
        <Menu position="bottom-start" withinPortal>
          <Menu.Target>
            <Button
              variant="default"
              size="compact-sm"
              leftSection={<IconPlus size={14} stroke={1.5} />}
              rightSection={<IconChevronDown size={14} stroke={1.5} />}
            >
              Add
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              onClick={() => {
                openPicker.current?.();
              }}
            >
              Attach a Copy…
            </Menu.Item>
            {native ? (
              <>
                <Menu.Item onClick={choose(() => chooseFile('Choose a file to link'))}>
                  Link a File…
                </Menu.Item>
                <Menu.Item onClick={choose(() => chooseFolder('Choose a folder to link'))}>
                  Link a Folder…
                </Menu.Item>
              </>
            ) : null}
            <Menu.Item
              onClick={() => {
                setTyping(true);
              }}
            >
              Type a Path…
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Group>
    </>
  );
  const count = attached.length + linked.length;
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
              attach.items.length > 0
                ? 'Attaching…'
                : count === 0
                  ? 'None. Drop one anywhere'
                  : `${String(count)} attached`
            }
            testId="task-attachments"
          >
            <Stack gap="xs">{body}</Stack>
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
