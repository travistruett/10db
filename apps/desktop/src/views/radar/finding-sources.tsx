import {
  DecisionId,
  KnowledgeItemKind,
  PrincipleId,
  SourceRole,
  type FindingSource,
} from '@10db/contracts';
import { Anchor, Group, Stack, Text } from '@mantine/core';
import dayjs from 'dayjs';
import { openWebLink } from '../../desktop/tauri';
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
  return parsed?.protocol === 'https:' ? parsed.host.replace(/^www\./, '') : null;
}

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
  return (
    <Group gap="sm" wrap="nowrap" align="baseline">
      <Text
        fz={12}
        w={64}
        style={{ flex: 'none' }}
        {...(source.kind === SourceRole.Primary ? {} : { c: 'dimmed' })}
      >
        {KIND_LABELS[source.kind]}
      </Text>
      <Group gap={8} wrap="nowrap" align="baseline" style={{ flex: 1, minWidth: 0 }}>
        {host !== null ? (
          <Anchor
            component="button"
            type="button"
            fz={13}
            ta="left"
            style={{ overflowWrap: 'anywhere' }}
            onClick={() => {
              openWebLink(source.url).catch(() => undefined);
            }}
          >
            {source.title}
          </Anchor>
        ) : record !== null ? (
          <Anchor
            component="button"
            type="button"
            fz={13}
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
        <Text fz={12} c="dimmed" style={{ flex: 'none', whiteSpace: 'nowrap' }}>
          {[host, when?.isValid() === true ? when.format('MMM D, YYYY') : source.date]
            .filter((part): part is string => part !== null && part !== undefined)
            .join(' · ')}
        </Text>
      </Group>
    </Group>
  );
}

/** A finding's sources, one row each. */
export function FindingSources({
  sources,
  onOpenRecord,
}: {
  readonly sources: readonly FindingSource[];
  readonly onOpenRecord: (record: RecordRef, label: string) => void;
}) {
  if (sources.length === 0) return null;
  return (
    <Stack gap={6} component="ul" m={0} p={0} style={{ listStyle: 'none' }} aria-label="Sources">
      {sources.map((source) => (
        <li key={`${source.kind}:${source.url}`}>
          <SourceRow source={source} onOpenRecord={onOpenRecord} />
        </li>
      ))}
    </Stack>
  );
}
