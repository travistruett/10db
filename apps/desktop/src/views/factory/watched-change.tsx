import {
  ReviewerVerdict,
  WatchpointLoudness,
  type WatchpointFileView,
  type WorkstreamId,
} from '@10db/contracts';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconCheck } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { useWatchpointHits } from '../../daemon/watchpoint-queries';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { WatchpointFolds, type Hit } from '../board/watchpoint-folds';
import { NoticeBody } from './notice-body';
import classes from './watched-change.module.css';

/** The files a watchpoint lists before the rest are left to View Changes. */
const FILES_SHOWN = 6;

const doubted = (file: WatchpointFileView): boolean => file.reviewerNote?.startsWith('⚠') === true;

/** What the reviewers made of one watchpoint's files: a concern, all clear, or nothing yet. */
function verdictOf({ files, review }: Hit): 'concern' | 'cleared' | null {
  if (files.some(doubted)) return 'concern';
  if (review !== null) return review.verdict === ReviewerVerdict.Clean ? 'cleared' : 'concern';
  return files.length > 0 && files.every((f) => f.reviewerNote?.startsWith('✓') === true)
    ? 'cleared'
    : null;
}

/** The file's name with its folder, which tells one `AGENTS.md` from another; the whole path is its tooltip. */
const shortPath = (path: string): string => path.split('/').slice(-2).join('/');

function WatchedFile({ file }: { readonly file: WatchpointFileView }) {
  const doubt = doubted(file);
  const note = file.reviewerNote?.replace(/^[✓⚠]\uFE0F?\s*/, '') ?? '';
  return (
    <li>
      <div className={classes['file']}>
        <span className={classes['path']} title={file.path}>
          {shortPath(file.path)}
        </span>
        <span className={classes['lines']}>
          {file.added === null
            ? 'binary'
            : `+${file.added.toLocaleString()} −${(file.removed ?? 0).toLocaleString()}`}
        </span>
      </div>
      {note === '' ? null : (
        <Text
          fz={12}
          lh={1.45}
          c={doubt ? 'yellow' : 'dimmed'}
          // A concern is read whole; what a clear file was cleared for is there to skim.
          {...(doubt ? {} : { lineClamp: 2, title: note })}
        >
          {note}
        </Text>
      )}
    </li>
  );
}

function Watched({ hit }: { readonly hit: Hit }) {
  const verdict = verdictOf(hit);
  const files = [...hit.files.filter(doubted), ...hit.files.filter((f) => !doubted(f))];
  const more = files.length - FILES_SHOWN;
  const { review } = hit;
  return (
    <Stack gap={6}>
      <Group gap="xs" wrap="nowrap">
        <Text size="sm" fw={600}>
          {hit.watchpoint.label}
        </Text>
        {verdict === null ? null : (
          <Group gap={4} wrap="nowrap" c={verdict === 'cleared' ? 'green' : 'yellow'}>
            {verdict === 'cleared' ? (
              <IconCheck size={14} stroke={2} aria-hidden />
            ) : (
              <IconAlertTriangle size={14} stroke={1.75} aria-hidden />
            )}
            <Text size="xs" inherit={false}>
              {verdict === 'cleared' ? 'Reviewer cleared it' : 'Reviewer has a concern'}
            </Text>
          </Group>
        )}
      </Group>
      {review === null ? null : (
        <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {review.notes === undefined ? review.reason : `${review.reason}\n${review.notes}`}
        </Text>
      )}
      <ul className={classes['files']} aria-label={`Files under ${hit.watchpoint.label}`}>
        {files.slice(0, FILES_SHOWN).map((file) => (
          <WatchedFile key={file.path} file={file} />
        ))}
        {more > 0 ? <li className={classes['file']}>{`and ${String(more)} more`}</li> : null}
      </ul>
    </Stack>
  );
}

/**
 * What a run touched under the builder's watchpoints, from the run's own reading: each watchpoint with what the reviewer
 * made of it, then its files. A run whose reading is gone shows the notice's words.
 */
export function WatchedChange({
  run,
  title,
  body,
  actions,
}: {
  readonly run: WorkstreamId;
  readonly title: string;
  readonly body: string;
  /** What stands beside View Changes. */
  readonly actions: ReactNode;
}) {
  const reading = useWatchpointHits(run);
  const [changesOpen, setChangesOpen] = useState(false);
  // One that holds a pull request is a card in the Inbox, never a notice.
  const hits = (reading.data?.hits ?? []).filter(
    (hit) => hit.watchpoint.loudness !== WatchpointLoudness.Hold,
  );
  if (reading.isPending)
    return <PageLoading shape={PageLoadingShape.Lines} rows={4} label="Reading the changes" />;
  if (hits.length === 0)
    return (
      <Stack gap="sm">
        <NoticeBody text={body} />
        <Group gap="xs">{actions}</Group>
      </Stack>
    );
  return (
    <Stack gap="md">
      {hits.map((hit) => (
        <Watched key={hit.watchpoint.key} hit={hit} />
      ))}
      <Group gap="xs">
        <Button
          size="xs"
          variant="default"
          onClick={() => {
            setChangesOpen(true);
          }}
        >
          View Changes
        </Button>
        {actions}
      </Group>
      <Modal
        opened={changesOpen}
        onClose={() => {
          setChangesOpen(false);
        }}
        title={title}
        size="xl"
      >
        <WatchpointFolds hits={hits} open="all" />
      </Modal>
    </Stack>
  );
}
