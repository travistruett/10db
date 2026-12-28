import {
  BUILDER_OWNS_LABELS,
  builderOwnsOf,
  type InboxItemDto,
  type ProjectId,
} from '@10db/contracts';
import { Group, Text } from '@mantine/core';
import type { Icon } from '@tabler/icons-react';
import { useContext, type ReactNode } from 'react';
import { ProjectLabel } from '../../shell/project-label';
import { absoluteTime } from '../../shell/relative';
import { shortAgo } from '../factory/short-ago';
import classes from './card-header.module.css';
import { CardInTask } from './card-surface';

/**
 * A card's head: its title on a line of its own, at most one sentence under it, why it is the builder's in a few
 * words, then one dim line saying where it comes from, how many and how long ago. A card with a `kind` word (a waiting or closed card's head) names it
 * on that line and the tier the builder owns, instead of a source. Where the card stands alone (`framed`) the
 * title is a row title's size, in the Inbox's content a pane's.
 */
export function CardHeader({
  item,
  icon: KindIcon,
  kind,
  source = null,
  sentence = null,
  why = null,
  count = 1,
  framed,
  quiet = false,
  extra = null,
}: {
  readonly item: Pick<InboxItemDto, 'title' | 'createdAt'> &
    Partial<Pick<InboxItemDto, 'detail' | 'kind'>> & {
      /** Null for something about several projects. */
      readonly projectId: ProjectId | null;
    };
  readonly icon: Icon;
  /** What the card is, in words; a head with none says where the card comes from instead. */
  readonly kind?: string;
  /** Where the card comes from, such as the task it is about, after the kind's icon. */
  readonly source?: ReactNode;
  /** The one sentence under the title, and the test id it carries. */
  readonly sentence?: { readonly text: string; readonly testId: string } | null;
  /** Why the decision is the builder's, in a few words. */
  readonly why?: string | null;
  /** How many identical cards the row stands for. */
  readonly count?: number;
  readonly framed: boolean;
  /** Nothing waits on the builder here, so its mark is not yellow. */
  readonly quiet?: boolean;
  /** Marks that follow on the meta line, such as a principle's kind or the session that asked. */
  readonly extra?: ReactNode;
}) {
  const inTask = useContext(CardInTask);
  // A builder card names which of the things only the builder owns it is, where that has a name to show.
  const owns =
    kind === undefined
      ? null
      : builderOwnsOf({
          detail: item.detail ?? null,
          ...(item.kind ? { kind: item.kind } : {}),
        });
  const tier = owns === null ? null : BUILDER_OWNS_LABELS[owns];
  return (
    <div className={classes['head']}>
      <Text
        className={classes['title']}
        fz={framed && !inTask ? 14 : 16}
        fw={inTask ? 500 : 600}
        c="var(--mantine-color-bright)"
      >
        {item.title}
      </Text>
      {sentence === null ? null : (
        <Text size="sm" className={classes['sentence']} data-testid={sentence.testId}>
          {sentence.text}
        </Text>
      )}
      {why === null ? null : (
        <Text size="sm" c="dimmed" data-testid="card-why">
          {`Why you: ${why}.`}
        </Text>
      )}
      <Group gap={8} wrap={source === null ? 'wrap' : 'nowrap'} className={classes['meta']}>
        <span className={classes['kind']} data-bare={kind === undefined || undefined}>
          <KindIcon
            size={14}
            stroke={1.75}
            className={classes['icon']}
            data-quiet={quiet || undefined}
            aria-hidden
          />
          {kind}
        </span>
        {source}
        {item.projectId === null ? null : (
          <>
            <span className={classes['dot']} aria-hidden />
            <ProjectLabel projectId={item.projectId} />
          </>
        )}
        {count > 1 ? (
          <>
            <span className={classes['dot']} aria-hidden />
            <span>{`${String(count)} identical`}</span>
          </>
        ) : null}
        <span className={classes['dot']} aria-hidden />
        <span title={absoluteTime(item.createdAt)} style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
          {shortAgo(item.createdAt)}
        </span>
        {tier === null ? null : (
          <>
            <span className={classes['dot']} aria-hidden />
            <span data-testid="card-owns">{`Yours: ${tier}`}</span>
          </>
        )}
        {extra}
      </Group>
    </div>
  );
}
