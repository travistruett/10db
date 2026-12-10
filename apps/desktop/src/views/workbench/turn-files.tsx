import type { PassFileChange, PassId, PassTurnId, TaskId } from '@10db/contracts';
import { Anchor, Box, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconExternalLink } from '@tabler/icons-react';
import { useState } from 'react';
import { HunkDiff } from '../../conversation';
import { useOpenInEditor, useTurnFileDiff } from '../../daemon/pass-queries';
import classes from './turn-files.module.css';

// Workbench spec §4.3: a turn's files under its reply. Each opens in the builder's editor at the first
// line the turn changed, with the pass's copy as the workspace; ⌥-click shows its diff in place. A hand
// edit in the copy is part of the pass: the agent's next turn sees it.

/** What opening a turn's files needs: the pass whose copy holds them, the page, and whether a turn works now. */
export interface TurnFilesEditing {
  readonly passId: PassId;
  readonly taskId: TaskId;
  /** A turn works on the page: an edit may collide with it, which the list says. */
  readonly working: boolean;
}

/** Opens files of the pass's copy in the builder's editor, each at the first line its turn changed. */
export function useOpenTurnFiles(passId: PassId): (files: readonly PassFileChange[]) => void {
  const editor = useOpenInEditor();
  return (files) => {
    for (const file of files)
      editor.mutate(
        {
          passId,
          path: file.path,
          ...(file.firstLine === null ? {} : { line: file.firstLine }),
        },
        {
          onError: (error) => {
            notifications.show({
              color: 'red',
              title: "Couldn't open the file",
              message: error.message,
            });
          },
        },
      );
  };
}

/** "src/views/" and "card.tsx": the folder, dimmed and cut from its start, then the name. */
function splitPath(path: string): { readonly dir: string; readonly name: string } {
  const at = path.lastIndexOf('/');
  return at < 0
    ? { dir: '', name: path }
    : { dir: path.slice(0, at + 1), name: path.slice(at + 1) };
}

/** One file's change in the turn, read when it is shown. */
function FileDiff({
  taskId,
  turnId,
  path,
}: {
  readonly taskId: TaskId;
  readonly turnId: PassTurnId;
  readonly path: string;
}) {
  const diff = useTurnFileDiff(taskId, turnId, path, true);
  if (diff.isPending)
    return (
      <Text size="xs" c="dimmed" pl={6}>
        Reading the change…
      </Text>
    );
  if (diff.isError)
    return (
      <Text size="xs" c="dimmed" pl={6}>
        {diff.error.message}
      </Text>
    );
  if (diff.data.hunks.length === 0)
    return (
      <Text size="xs" c="dimmed" pl={6}>
        No change to show.
      </Text>
    );
  return (
    <Stack gap={4} pl={6}>
      {diff.data.hunks.map((hunk, i) => (
        <HunkDiff key={i} hunk={hunk} first={i === 0} />
      ))}
      {diff.data.truncated ? (
        <Text size="xs" c="dimmed">
          The rest is left out.
        </Text>
      ) : null}
    </Stack>
  );
}

/**
 * A file the turn removed: lines gone, none added, and no line on the new side to go to. It is no longer in the
 * copy, so its row is text, not a link to the editor.
 */
const wasDeleted = (file: PassFileChange): boolean =>
  file.added === 0 && file.removed > 0 && file.firstLine === null;

/** The files a turn changed, one quiet row each, with a head line when there are several. */
export function TurnFiles({
  files,
  turnId,
  editing,
}: {
  readonly files: readonly PassFileChange[];
  readonly turnId: PassTurnId;
  readonly editing: TurnFilesEditing;
}) {
  const open = useOpenTurnFiles(editing.passId);
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  if (files.length === 0) return null;
  const toggle = (path: string): void => {
    setShown((was) => {
      const next = new Set(was);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };
  return (
    <Stack gap={2}>
      {files.length > 1 ? (
        <Group gap={6}>
          <Text size="xs" c="dimmed">
            {`${String(files.length)} files changed ·`}
          </Text>
          <Anchor
            component="button"
            type="button"
            size="xs"
            onClick={() => {
              open(files.filter((file) => !wasDeleted(file)));
            }}
          >
            Open All
          </Anchor>
        </Group>
      ) : null}
      <Box
        component="ul"
        aria-label="Files this turn changed"
        m={0}
        p={0}
        style={{ listStyle: 'none' }}
      >
        {files.map((file) => {
          const { dir, name } = splitPath(file.path);
          if (wasDeleted(file))
            return (
              <li key={file.path}>
                <Group
                  gap={8}
                  wrap="nowrap"
                  className={classes['row']}
                  title="Deleted in this turn"
                >
                  <Text
                    size="xs"
                    ff="monospace"
                    c="dimmed"
                    td="line-through"
                    style={{ flex: 'none' }}
                  >
                    {name}
                  </Text>
                  <Text
                    size="xs"
                    ff="monospace"
                    c="dimmed"
                    truncate="start"
                    style={{ minWidth: 0 }}
                  >
                    {dir}
                  </Text>
                  <Box style={{ flex: 1 }} />
                  <Text size="xs" c="dimmed" ff="monospace" style={{ flex: 'none' }}>
                    deleted
                  </Text>
                </Group>
              </li>
            );
          return (
            <li key={file.path}>
              <UnstyledButton
                className={classes['row']}
                title={`Open ${file.path} in your editor; ⌥-click shows the change here`}
                aria-expanded={shown.has(file.path)}
                onClick={(event) => {
                  if (event.altKey) toggle(file.path);
                  else open([file]);
                }}
              >
                <Text size="xs" ff="monospace" style={{ flex: 'none' }}>
                  {name}
                </Text>
                <Text
                  size="xs"
                  ff="monospace"
                  c="dimmed"
                  truncate="start"
                  style={{ minWidth: 0, flex: '0 1 auto' }}
                >
                  {dir}
                </Text>
                <Box style={{ flex: 1 }} />
                <Text size="xs" c="dimmed" ff="monospace" style={{ flex: 'none' }}>
                  +{file.added} −{file.removed}
                </Text>
                <IconExternalLink size={12} className={classes['open']} aria-hidden />
              </UnstyledButton>
              {shown.has(file.path) ? (
                <FileDiff taskId={editing.taskId} turnId={turnId} path={file.path} />
              ) : null}
            </li>
          );
        })}
      </Box>
      {editing.working ? (
        <Text size="xs" c="dimmed">
          The agent is mid-turn; your edit may collide.
        </Text>
      ) : null}
    </Stack>
  );
}
