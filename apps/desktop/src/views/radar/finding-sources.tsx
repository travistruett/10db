import {
  DecisionId,
  KnowledgeItemKind,
  PrincipleId,
  SourceRole,
  type FindingSource,
} from '@10db/contracts';
import { Anchor, Badge, Box, Group, Stack, Text } from '@mantine/core';
import dayjs from 'dayjs';
import { openWebLink } from '../../desktop/tauri';
import { showPageNotOpened } from '../../shell/page-not-opened';
import type { RecordRef } from '../../daemon/knowledge-queries';

const KIND_LABELS: Readonly<Record<SourceRole, string>> = {
  [SourceRole.Primary]: 'Primary',
  [SourceRole.Lead]: 'Lead',
  [SourceRole.Yours]: 'Yours',
};

/** The Knowledge record a Yours source names, when its address is one. */
function knowledgeRecord(url: string): RecordRef | null {
  const decision = DecisionId.safeParse(url);
  if (decision.success) return { kind: KnowledgeItemKind.Decision, id: decision.data };
  const principle = PrincipleId.safeParse(url);
  if (principle.success) return { kind: KnowledgeItemKind.Principle, id: principle.data };
  return null;
}

function hostOf(url: string): string | null {
  const parsed = URL.parse(url);
  // `openWebLink` refuses an address with a user name in it, so that source is text and not a link.
  return parsed?.protocol === 'https:' && parsed.username === '' && parsed.password === ''
    ? parsed.host.replace(/^www\./, '')
    : null;
}

const KIND_COLORS: Readonly<Record<SourceRole, string>> = {
  [SourceRole.Primary]: 'blue',
  [SourceRole.Lead]: 'gray',
  [SourceRole.Yours]: 'grape',
};

function SourceRow({
  source,
  onOpenRecord,
}: {
  readonly source: FindingSource;
  readonly onOpenRecord: (record: RecordRef, label: string) => void;
}) {
  const host = hostOf(source.url);
  const record = source.kind === SourceRole.Yours ? knowledgeRecord(source.url) : null;
  const when = source.date === undefined ? null : dayjs(source.date);
  const where = [host, when?.isValid() === true ? when.format('MMM D, YYYY') : source.date]
    .filter((part): part is string => part !== null && part !== undefined)
    .join(' · ');
  return (
    <Group gap="md" wrap="nowrap" align="flex-start" px="md" py={10}>
      <Box w={64} style={{ flex: 'none' }} pt={1}>
        <Badge size="sm" variant="light" color={KIND_COLORS[source.kind]} tt="none">
          {KIND_LABELS[source.kind]}
        </Badge>
      </Box>
      <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
        {host !== null ? (
          <Anchor
            component="button"
            type="button"
            fz={14}
            c="var(--mantine-color-bright)"
            underline="hover"
            ta="left"
            style={{ overflowWrap: 'anywhere' }}
            onClick={() => {
              openWebLink(source.url).catch(() => {
                showPageNotOpened(source.url);
              });
            }}
          >
            {source.title}
          </Anchor>
        ) : record !== null ? (
          <Anchor
            component="button"
            type="button"
            fz={14}
            c="var(--mantine-color-bright)"
            underline="hover"
            ta="left"
            onClick={() => {
              onOpenRecord(record, source.title);
            }}
          >
            {source.title}
          </Anchor>
        ) : (
          <Text fz={13} ff="monospace" style={{ overflowWrap: 'anywhere' }}>
            {source.title}
          </Text>
        )}
        {where === '' ? null : (
          <Text fz={12} c="dimmed">
            {where}
          </Text>
        )}
      </Stack>
    </Group>
  );
}

/**
 * A finding's sources as a bordered list, one row each: its kind (Primary, Lead or Yours) as a badge, then its
 * title as a link with the site and date under it.
 */
export function FindingSources({
  sources,
  onOpenRecord,
}: {
  readonly sources: readonly FindingSource[];
  readonly onOpenRecord: (record: RecordRef, label: string) => void;
}) {
  if (sources.length === 0) return null;
  return (
    <Box
      component="ul"
      m={0}
      p={0}
      aria-label="Sources"
      style={{
        listStyle: 'none',
        border: '1px solid var(--mantine-color-default-border)',
        borderRadius: 'var(--mantine-radius-md)',
        overflow: 'hidden',
      }}
    >
      {sources.map((source, index) => (
        <li
          key={`${source.kind}:${source.url}`}
          style={
            index === 0 ? undefined : { borderTop: '1px solid var(--mantine-color-default-border)' }
          }
        >
          <SourceRow source={source} onOpenRecord={onOpenRecord} />
        </li>
      ))}
    </Box>
  );
}
