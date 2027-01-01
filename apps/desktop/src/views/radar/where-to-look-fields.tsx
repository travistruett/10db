import { TopicSourceKind, type TopicSource } from '@10db/contracts';
import { HttpsUrl } from '@10db/contracts';
import {
  ActionIcon,
  Button,
  Group,
  Input,
  Select,
  Stack,
  TagsInput,
  TextInput,
} from '@mantine/core';
import { IconPlus, IconX } from '@tabler/icons-react';
import { DictatedTextInput } from '../../conversation/dictated-field';

/** The most the daemon keeps of each list. */
const SOURCES_MAX = 30;
const MEASURES_MAX = 20;

const KINDS = [
  { value: TopicSourceKind.Primary, label: 'Primary' },
  { value: TopicSourceKind.Lead, label: 'Lead' },
];

function kindOf(value: string | null): TopicSourceKind {
  return value === TopicSourceKind.Primary ? TopicSourceKind.Primary : TopicSourceKind.Lead;
}

/** One row per source: its link, whether a finding may rely on it, and a remove. A row that is not an https link says so. */
export function SourcesField({
  sources,
  onChange,
  onLeave,
}: {
  readonly sources: readonly TopicSource[];
  readonly onChange: (next: readonly TopicSource[], commit: boolean) => void;
  readonly onLeave: () => void;
}) {
  return (
    <Input.Wrapper
      label="Sources"
      description="A primary source is one a finding may rely on; a lead is a place to look."
    >
      <Stack gap="xs" mt={4}>
        {sources.map((source, index) => {
          const bad = source.url.trim() !== '' && !HttpsUrl.safeParse(source.url.trim()).success;
          return (
            <Group key={index} gap="xs" wrap="nowrap" align="flex-start">
              <TextInput
                flex={1}
                miw={0}
                size="sm"
                aria-label={`Source ${String(index + 1)} link`}
                placeholder="https://"
                value={source.url}
                error={bad ? 'Use an https link.' : undefined}
                onChange={(event) => {
                  onChange(
                    sources.map((s, i) =>
                      i === index ? { ...s, url: event.currentTarget.value } : s,
                    ),
                    false,
                  );
                }}
                onBlur={onLeave}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') onLeave();
                }}
              />
              <Select
                size="sm"
                w={110}
                aria-label={`Source ${String(index + 1)} kind`}
                allowDeselect={false}
                data={KINDS}
                value={source.kind}
                onChange={(kind) => {
                  onChange(
                    sources.map((s, i) => (i === index ? { ...s, kind: kindOf(kind) } : s)),
                    true,
                  );
                }}
              />
              <ActionIcon
                variant="subtle"
                color="gray"
                size="lg"
                aria-label={`Remove source ${String(index + 1)}`}
                onClick={() => {
                  onChange(
                    sources.filter((_, i) => i !== index),
                    true,
                  );
                }}
              >
                <IconX size={14} stroke={1.5} />
              </ActionIcon>
            </Group>
          );
        })}
        <Button
          variant="default"
          size="xs"
          style={{ alignSelf: 'flex-start' }}
          disabled={sources.length >= SOURCES_MAX}
          leftSection={<IconPlus size={14} stroke={1.5} />}
          onClick={() => {
            onChange([...sources, { url: '', kind: TopicSourceKind.Lead }], false);
          }}
        >
          Add Source
        </Button>
      </Stack>
    </Input.Wrapper>
  );
}

/** Read first and Leave alone: lists of short entries. */
export function TagsField({
  label,
  placeholder,
  maxLength,
  maxTags,
  value,
  onChange,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly maxLength: number;
  /** The most entries the topic holds. */
  readonly maxTags: number;
  readonly value: readonly string[];
  readonly onChange: (next: readonly string[]) => void;
}) {
  return (
    <TagsInput
      label={label}
      size="sm"
      placeholder={placeholder}
      maxLength={maxLength}
      maxTags={maxTags}
      splitChars={[]}
      acceptValueOnBlur
      value={[...value]}
      onChange={onChange}
    />
  );
}

/** One input per measure, then Add Measure. A blank one stays in the form and is never sent. */
export function MeasuresField({
  measures,
  onChange,
  onLeave,
}: {
  readonly measures: readonly string[];
  readonly onChange: (next: readonly string[], commit: boolean) => void;
  readonly onLeave: () => void;
}) {
  return (
    <Input.Wrapper label="Measures" description="What makes a finding worth acting on.">
      <Stack gap="xs" mt={4}>
        {measures.map((measure, index) => (
          <Group key={index} gap="xs" wrap="nowrap">
            <DictatedTextInput
              flex={1}
              miw={0}
              size="sm"
              aria-label={`Measure ${String(index + 1)}`}
              placeholder="How you will know it is true"
              maxLength={300}
              value={measure}
              onChange={(event) => {
                onChange(
                  measures.map((m, i) => (i === index ? event.currentTarget.value : m)),
                  false,
                );
              }}
              onBlur={onLeave}
              onKeyDown={(event) => {
                if (event.key === 'Enter') onLeave();
              }}
            />
            <ActionIcon
              variant="subtle"
              color="gray"
              size="lg"
              aria-label={`Remove measure ${String(index + 1)}`}
              onClick={() => {
                onChange(
                  measures.filter((_, i) => i !== index),
                  true,
                );
              }}
            >
              <IconX size={14} stroke={1.5} />
            </ActionIcon>
          </Group>
        ))}
        <Button
          variant="default"
          size="xs"
          style={{ alignSelf: 'flex-start' }}
          disabled={measures.length >= MEASURES_MAX}
          leftSection={<IconPlus size={14} stroke={1.5} />}
          onClick={() => {
            onChange([...measures, ''], false);
          }}
        >
          Add Measure
        </Button>
      </Stack>
    </Input.Wrapper>
  );
}
