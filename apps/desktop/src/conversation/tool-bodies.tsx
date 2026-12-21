import { OUTPUT_TAIL_CHARS, type ToolCallView } from '@10db/contracts';
import { Anchor, Box, Group, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { HunkDiff } from './hunk-diff';
import { withoutTerminalCodes } from './terminal-text';

// What an opened row holds, by the call's kind (sessions UI spec §7.3). Full output and patches
// load from disk only when the screen passes `loadFull`.

type Call<K extends ToolCallView['kind']> = Extract<ToolCallView, { kind: K }>;

/** The lines a peek or an auto-opened failed command shows. */
export const PEEK_LINES = 8;

/** Where the daemon stops reading an edit's changed lines (`EDIT_LINES_CAP` in sessions/hunks.ts). */
const EDIT_CUT_WORDS = 'Cut at 1,500 changed lines';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${String(Math.round(kb))} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

/** Mono text on `bg_0` inside a 1 px `bg_2` border, at most 320 px tall, less the terminal's codes. */
function Output({ children, testId }: { readonly children: string; readonly testId?: string }) {
  return (
    <Box
      component="pre"
      data-testid={testId}
      m={0}
      p={8}
      ff="monospace"
      fz="xs"
      mah={320}
      style={{
        overflow: 'auto',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        background: 'var(--mantine-color-body)',
        border: '1px solid var(--mantine-color-default-border)',
        borderRadius: 'var(--mantine-radius-sm)',
      }}
    >
      {withoutTerminalCodes(children)}
    </Box>
  );
}

/** A link-styled control that loads the full text from disk and shows it in place. */
function LoadFull({
  label,
  callId,
  loadFull,
  onLoaded,
}: {
  readonly label: string;
  readonly callId: string;
  readonly loadFull: (callId: string) => Promise<string>;
  readonly onLoaded: (text: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <Anchor
        component="button"
        type="button"
        size="xs"
        onClick={() => {
          loadFull(callId).then(onLoaded, () => {
            setFailed(true);
          });
        }}
      >
        {label}
      </Anchor>
      {failed && (
        <Text size="xs" c="red">
          It could not be loaded.
        </Text>
      )}
    </>
  );
}

/** The lines of a running command's output the row shows beneath it. */
const LIVE_TAIL_LINES = 6;

/** The last lines of a running command's output, dim and mono under its row, less the terminal's codes. */
export function LiveTail({ call }: { readonly call: Call<'command'> }) {
  // A progress bar redraws its line with `\r`: only what follows the last one is on screen.
  const lines = withoutTerminalCodes(call.outputTail)
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => line.slice(line.lastIndexOf('\r') + 1))
    .slice(-LIVE_TAIL_LINES);
  if (lines.join('') === '') return null;
  return (
    <Box
      component="pre"
      data-testid="command-live-tail"
      m={0}
      pl={28}
      pb={4}
      ff="monospace"
      fz="xs"
      c="dimmed"
      // One long unbroken line wraps, so the block is also capped in height, showing its end.
      mah={LIVE_TAIL_LINES * 18 + 4}
      style={{
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
      }}
    >
      {lines.join('\n')}
    </Box>
  );
}

export function CommandBody({
  call,
  peek,
  loadFull,
}: {
  readonly call: Call<'command'>;
  /** Only the last lines, as a failed command opens by itself. */
  readonly peek: boolean;
  readonly loadFull: ((callId: string) => Promise<string>) | undefined;
}) {
  const [full, setFull] = useState<string | null>(null);
  const tail = peek ? call.outputTail.split('\n').slice(-PEEK_LINES).join('\n') : call.outputTail;
  const cut = call.outputBytes > new TextEncoder().encode(call.outputTail).length;
  // A denied or silent command has no output: no empty box.
  const text = full ?? tail;
  if (text === '' && !cut) return null;
  return (
    <Stack gap={4}>
      {text === '' ? null : <Output testId="command-output">{text}</Output>}
      {cut && full === null && (
        <Group gap={6}>
          <Text size="xs" c="dimmed">
            {`Showing the last ${formatBytes(OUTPUT_TAIL_CHARS)} of ${formatBytes(call.outputBytes)}`}
          </Text>
          {loadFull !== undefined && (
            <LoadFull
              label="Show All Output"
              callId={call.id}
              loadFull={loadFull}
              onLoaded={setFull}
            />
          )}
        </Group>
      )}
    </Stack>
  );
}

/** The peek under an edit: its first hunk, at most `PEEK_LINES` lines. */
export function EditPeek({ call }: { readonly call: Call<'edit'> }) {
  const [first] = call.hunks;
  if (first === undefined) return null;
  return (
    <Box data-peek={call.id}>
      <HunkDiff hunk={first} first maxLines={PEEK_LINES} />
    </Box>
  );
}

export function EditBody({
  call,
  loadFull,
}: {
  readonly call: Call<'edit'>;
  readonly loadFull: ((callId: string) => Promise<string>) | undefined;
}) {
  const [whole, setWhole] = useState(false);
  const [patch, setPatch] = useState<string | null>(null);
  return (
    <Stack gap={6}>
      {whole ? (
        call.hunks.map((h, i) => <HunkDiff key={i} hunk={h} first={i === 0} />)
      ) : (
        <EditPeek call={call} />
      )}
      <Group gap={6}>
        {!whole && call.hunks.length > 0 && (
          <Anchor
            component="button"
            type="button"
            size="xs"
            onClick={() => {
              setWhole(true);
            }}
          >
            Show Full Diff
          </Anchor>
        )}
        {call.truncated && (
          <>
            <Text size="xs" c="dimmed">
              {EDIT_CUT_WORDS}
            </Text>
            {loadFull !== undefined && patch === null && (
              <LoadFull
                label="Open Full Patch"
                callId={call.id}
                loadFull={loadFull}
                onLoaded={setPatch}
              />
            )}
          </>
        )}
      </Group>
      {patch !== null && <Output>{patch}</Output>}
    </Stack>
  );
}

/** What an opened read adds to its row: the lines it read. A search's row already says its pattern and matches. */
export function ReadDetail({ call }: { readonly call: Call<'read'> }) {
  if (call.range === null) return null;
  const { offset, limit } = call.range;
  return (
    <Text size="xs" c="dimmed">
      {limit === null
        ? `From line ${String(offset + 1)}`
        : `Lines ${String(offset + 1)}–${String(offset + limit)}`}
    </Text>
  );
}

/** One line of a read or a search, as a group lists it. */
export function ReadLine({ call }: { readonly call: ToolCallView }) {
  switch (call.kind) {
    case 'read': {
      const range =
        call.range === null
          ? null
          : call.range.limit === null
            ? `from line ${String(call.range.offset + 1)}`
            : `lines ${String(call.range.offset + 1)}–${String(call.range.offset + call.range.limit)}`;
      return (
        <Group gap={6} wrap="nowrap">
          <Text size="xs" ff="monospace" truncate="end">
            {call.path}
          </Text>
          {range !== null && (
            <Text size="xs" c="dimmed">
              {range}
            </Text>
          )}
        </Group>
      );
    }
    case 'search':
      return (
        <Group gap={6} wrap="nowrap">
          <Text size="xs" ff="monospace" truncate="end">
            {call.pattern}
          </Text>
          {call.matchCount !== null && (
            <Text size="xs" c="dimmed">
              {`${String(call.matchCount)} ${call.matchCount === 1 ? 'match' : 'matches'}`}
            </Text>
          )}
        </Group>
      );
    case 'command':
    case 'edit':
    case 'mcp':
    case 'subagent':
    case 'web':
    case 'other':
      return null;
  }
}

export function McpBody({ call }: { readonly call: Call<'mcp'> }) {
  return (
    <Stack gap={4}>
      {call.argumentsPreview !== '' && <Output>{call.argumentsPreview}</Output>}
      {call.error !== null ? (
        <Text size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {call.error}
        </Text>
      ) : (
        call.resultTail !== null && <Output>{call.resultTail}</Output>
      )}
    </Stack>
  );
}

export function PreviewBody({ text }: { readonly text: string | null }) {
  if (text === null || text === '') return null;
  return <Output>{text}</Output>;
}

/** What a failed call said, quiet as the row's own "failed": a read's error, or the command it read through. */
export function FailureText({ text }: { readonly text: string }) {
  return (
    <Text size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {text}
    </Text>
  );
}
