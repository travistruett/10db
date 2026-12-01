import {
  HttpsUrl,
  ReleaseCheck,
  ReleaseLevel,
  ReleaseSource,
  TellMe,
  TopicEvery,
  TopicSourceKind,
  type AccountDto,
  type AccountId,
  type ProjectViewDto,
  type ResearchProjects,
  type TopicRhythm,
  type TopicSource,
} from '@10db/contracts';
import {
  ActionIcon,
  Group,
  MultiSelect,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  TagsInput,
  TextInput,
  Text,
  Textarea,
} from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { CreateButton } from '../../shell/create-button';
import { AccountSelect } from '../settings/account-select';
import { rhythmFor, TELL_ME_LABEL } from './brief-values';
import { ALL_PROJECTS, pickChecked, projectsOf, type CheckedAgainst } from './check-against';
import { WEEKDAY_OPTIONS } from './topic-words';

// The controlled editors of a topic's brief fields. New Topic and the topic page's Edit Topic both draw them in
// place, and each field saves as it is left.

export interface EditorProps<T> {
  readonly value: T;
  readonly onChange: (next: T) => void;
  /** Enter was pressed in a single-line field. */
  readonly onEnter?: () => void;
  readonly autoFocus?: boolean;
  readonly label: string;
}

export function NameEditor({ value, onChange, onEnter, autoFocus, label }: EditorProps<string>) {
  return (
    <TextInput
      aria-label={label}
      value={value}
      maxLength={80}
      data-autofocus={autoFocus === true ? true : undefined}
      onChange={(event) => {
        onChange(event.currentTarget.value);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          onEnter?.();
        }
      }}
    />
  );
}

export function ObjectiveEditor({
  value,
  onChange,
  onEnter,
  autoFocus,
  label,
}: EditorProps<string>) {
  return (
    <Textarea
      aria-label={label}
      autosize
      minRows={2}
      maxRows={10}
      maxLength={2000}
      value={value}
      data-autofocus={autoFocus === true ? true : undefined}
      onChange={(event) => {
        onChange(event.currentTarget.value);
      }}
      // Enter saves, as in every brief field; Shift+Enter is a new line.
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          onEnter?.();
        }
      }}
    />
  );
}

/** What the Check against select holds for a topic's projects. */
export function checkedOf(projects: ResearchProjects): CheckedAgainst {
  return 'all' in projects ? [ALL_PROJECTS] : projects.ids;
}

export function ProjectsEditor({
  value,
  onChange,
  projects,
  autoFocus,
  label,
}: EditorProps<ResearchProjects> & { readonly projects: readonly ProjectViewDto[] }) {
  const checked = checkedOf(value);
  return (
    <MultiSelect
      aria-label={label}
      searchable
      hidePickedOptions={false}
      data-autofocus={autoFocus === true ? true : undefined}
      styles={{ pillsList: { flexWrap: 'wrap' } }}
      data={[
        { value: ALL_PROJECTS, label: 'All projects' },
        ...projects.map((p) => ({ value: p.id, label: p.name })),
      ]}
      value={[...checked]}
      onChange={(next) => {
        const picked = projectsOf(pickChecked(checked, next), projects);
        // A topic reads at least one project: emptying the select leaves it as it was.
        if (picked !== null) onChange(picked);
      }}
    />
  );
}

export function TagsEditor({
  value,
  onChange,
  autoFocus,
  label,
  placeholder,
  maxLength,
}: EditorProps<readonly string[]> & {
  readonly placeholder: string;
  readonly maxLength: number;
}) {
  return (
    <TagsInput
      aria-label={label}
      placeholder={placeholder}
      maxLength={maxLength}
      splitChars={[]}
      acceptValueOnBlur
      data-autofocus={autoFocus === true ? true : undefined}
      value={[...value]}
      onChange={onChange}
    />
  );
}

const KIND_LABEL: Readonly<Record<TopicSourceKind, string>> = {
  [TopicSourceKind.Primary]: 'Primary',
  [TopicSourceKind.Lead]: 'Lead',
};

interface SourceRow {
  readonly url: string;
  readonly kind: TopicSourceKind;
}

function validSources(rows: readonly SourceRow[]): TopicSource[] {
  return rows.flatMap((row) => {
    const url = HttpsUrl.safeParse(row.url.trim());
    return url.success ? [{ url: url.data, kind: row.kind }] : [];
  });
}

/** Sources: a link with Primary or Lead, and Add Source. A row that is not an https link shows why and is not kept. */
export function SourcesEditor({ value, onChange, label }: EditorProps<readonly TopicSource[]>) {
  const [rows, setRows] = useState<readonly SourceRow[]>(() =>
    value.map((source) => ({ url: source.url, kind: source.kind })),
  );
  const update = (next: readonly SourceRow[]): void => {
    setRows(next);
    onChange(validSources(next));
  };
  return (
    <Stack gap="xs" role="group" aria-label={label}>
      {rows.map((row, index) => {
        const bad = row.url.trim() !== '' && !HttpsUrl.safeParse(row.url.trim()).success;
        return (
          <Group key={index} gap="xs" wrap="nowrap" align="flex-start">
            <TextInput
              flex={1}
              miw={0}
              aria-label={`Source ${String(index + 1)} link`}
              placeholder="https://"
              value={row.url}
              error={bad ? 'Use an https link.' : undefined}
              data-autofocus={index === rows.length - 1 && row.url === '' ? true : undefined}
              onChange={(event) => {
                update(
                  rows.map((r, i) => (i === index ? { ...r, url: event.currentTarget.value } : r)),
                );
              }}
            />
            <SegmentedControl
              size="xs"
              aria-label={`Source ${String(index + 1)} kind`}
              value={row.kind}
              data={Object.values(TopicSourceKind).map((kind) => ({
                value: kind,
                label: KIND_LABEL[kind],
              }))}
              onChange={(kind) => {
                update(
                  rows.map((r, i) =>
                    i === index
                      ? {
                          ...r,
                          kind:
                            kind === TopicSourceKind.Primary
                              ? TopicSourceKind.Primary
                              : TopicSourceKind.Lead,
                        }
                      : r,
                  ),
                );
              }}
            />
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={`Remove source ${String(index + 1)}`}
              mt={2}
              onClick={() => {
                update(rows.filter((_, i) => i !== index));
              }}
            >
              <IconX size={14} stroke={1.5} />
            </ActionIcon>
          </Group>
        );
      })}
      <CreateButton
        label="Add Source"
        onClick={() => {
          setRows([...rows, { url: '', kind: TopicSourceKind.Lead }]);
        }}
      />
    </Stack>
  );
}

const EVERY_OPTIONS: readonly { readonly value: TopicEvery; readonly label: string }[] = [
  { value: TopicEvery.Daily, label: 'Daily' },
  { value: TopicEvery.Weekly, label: 'Weekly' },
  { value: TopicEvery.TwoWeeks, label: 'Every Two Weeks' },
  { value: TopicEvery.Monthly, label: 'Monthly' },
  { value: TopicEvery.OnRelease, label: 'When a new release appears' },
];

const RELEASE_SOURCE_OPTIONS = [
  { value: ReleaseSource.Github, label: 'GitHub' },
  { value: ReleaseSource.Npm, label: 'npm' },
];

const RELEASE_CHECK_OPTIONS = [
  { value: ReleaseCheck.Daily, label: 'Daily' },
  { value: ReleaseCheck.Weekly, label: 'Weekly' },
];

const RELEASE_LEVEL_OPTIONS = [
  { value: ReleaseLevel.Any, label: 'Any release' },
  { value: ReleaseLevel.Minor, label: 'Minor or bigger' },
  { value: ReleaseLevel.Major, label: 'Major only' },
];

function isEvery(value: string | null): value is TopicEvery {
  return EVERY_OPTIONS.some((option) => option.value === value);
}

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

type ReleaseRhythm = Extract<TopicRhythm, { readonly every: typeof TopicEvery.OnRelease }>;

/** A row of the release editor: a dim name, then its controls. */
function EditorRow({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <Group gap="xs" wrap="wrap" align="center">
      <Text size="sm" c="dimmed" w={52}>
        {name}
      </Text>
      {children}
    </Group>
  );
}

/** What a release rhythm watches, how big a step counts, and how often and when it is checked. */
function ReleaseRhythmEditor({
  release,
  onChange,
  onEnter,
}: {
  readonly release: ReleaseRhythm;
  readonly onChange: (next: TopicRhythm) => void;
  readonly onEnter: (() => void) | undefined;
}) {
  const watched = release.release;
  const enter = (event: KeyboardEvent): void => {
    if (event.key === 'Enter') onEnter?.();
  };
  return (
    <Stack gap="xs">
      <EditorRow name="Watch">
        <Select
          aria-label="Release source"
          w={110}
          allowDeselect={false}
          data={RELEASE_SOURCE_OPTIONS}
          value={watched.source}
          onChange={(next) => {
            if (next === ReleaseSource.Github || next === ReleaseSource.Npm)
              onChange({ ...release, release: { ...watched, source: next } });
          }}
        />
        <TextInput
          aria-label="Release name"
          w={240}
          placeholder={
            watched.source === ReleaseSource.Github ? 'owner/repo' : 'package or @scope/name'
          }
          value={watched.name}
          onChange={(event) => {
            onChange({ ...release, release: { ...watched, name: event.currentTarget.value } });
          }}
          onKeyDown={enter}
        />
      </EditorRow>
      <EditorRow name="Count">
        <Select
          aria-label="Count"
          w={190}
          allowDeselect={false}
          data={RELEASE_LEVEL_OPTIONS}
          value={watched.level}
          onChange={(next) => {
            if (
              next === ReleaseLevel.Any ||
              next === ReleaseLevel.Minor ||
              next === ReleaseLevel.Major
            )
              onChange({ ...release, release: { ...watched, level: next } });
          }}
        />
      </EditorRow>
      <EditorRow name="Check">
        <Select
          aria-label="Check"
          w={110}
          allowDeselect={false}
          data={RELEASE_CHECK_OPTIONS}
          value={release.check}
          onChange={(next) => {
            if (next === ReleaseCheck.Daily || next === ReleaseCheck.Weekly)
              onChange({ ...release, check: next, weekday: release.weekday ?? 1 });
          }}
        />
        {release.check === ReleaseCheck.Weekly ? (
          <Select
            aria-label="Day of the week"
            w={140}
            allowDeselect={false}
            data={WEEKDAY_OPTIONS}
            value={String(release.weekday ?? 1)}
            onChange={(next) => {
              if (next !== null) onChange({ ...release, weekday: Number(next) });
            }}
          />
        ) : null}
        <Text size="sm" c="dimmed">
          at
        </Text>
        <TextInput
          aria-label="Time of day"
          type="time"
          w={110}
          value={release.time}
          onChange={(event) => {
            const time = event.currentTarget.value;
            if (TIME_OF_DAY.test(time)) onChange({ ...release, time });
          }}
          onKeyDown={enter}
        />
      </EditorRow>
    </Stack>
  );
}

/** Rhythm: how often, then the day and the time of day on this Mac's clock. */
export function RhythmEditor({
  value,
  onChange,
  onEnter,
  autoFocus,
  label,
}: EditorProps<TopicRhythm | null>) {
  const current = value ?? rhythmFor(TopicEvery.Weekly, null);
  const weekly = current.every === TopicEvery.Weekly || current.every === TopicEvery.TwoWeeks;
  const kind = (
    <Select
      aria-label="How often"
      w={current.every === TopicEvery.OnRelease ? '100%' : 160}
      allowDeselect={false}
      data-autofocus={autoFocus === true ? true : undefined}
      data={EVERY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
      value={current.every}
      onChange={(next) => {
        if (isEvery(next)) onChange(rhythmFor(next, current));
      }}
    />
  );
  if (current.every === TopicEvery.OnRelease)
    return (
      <Stack gap="xs" role="group" aria-label={label}>
        {kind}
        <ReleaseRhythmEditor release={current} onChange={onChange} onEnter={onEnter} />
      </Stack>
    );
  return (
    <Group gap="xs" wrap="wrap" role="group" aria-label={label} align="flex-end">
      {kind}
      {weekly ? (
        <Select
          aria-label="Day of the week"
          w={140}
          allowDeselect={false}
          data={WEEKDAY_OPTIONS}
          value={String(current.weekday ?? 1)}
          onChange={(next) => {
            if (next !== null) onChange({ ...current, weekday: Number(next) });
          }}
        />
      ) : null}
      {current.every === TopicEvery.Monthly ? (
        <NumberInput
          aria-label="Day of the month"
          w={110}
          min={1}
          max={31}
          allowDecimal={false}
          prefix="Day "
          value={current.dayOfMonth ?? 1}
          onChange={(next) => {
            if (typeof next === 'number') onChange({ ...current, dayOfMonth: next });
          }}
        />
      ) : null}
      <TextInput
        aria-label="Time of day"
        type="time"
        w={110}
        value={current.time}
        onChange={(event) => {
          const time = event.currentTarget.value;
          if (TIME_OF_DAY.test(time)) onChange({ ...current, time });
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onEnter?.();
        }}
      />
    </Group>
  );
}

export function AccountEditor({
  value,
  onChange,
  accounts,
  label,
}: EditorProps<AccountId | null> & { readonly accounts: readonly AccountDto[] }) {
  return (
    <AccountSelect
      aria-label={label}
      accounts={accounts}
      clearable
      placeholder="The account its project uses"
      value={value}
      onChange={(next) => {
        const found = accounts.find((a) => a.id === next);
        onChange(found?.id ?? null);
      }}
    />
  );
}

export function CapEditor({ value, onChange, onEnter, label }: EditorProps<number | null>) {
  return (
    <Group gap="xs" wrap="nowrap">
      <NumberInput
        aria-label={label}
        w={140}
        min={1}
        max={5000}
        allowDecimal={false}
        allowNegative={false}
        placeholder="Radar's cap"
        suffix="k tokens"
        value={value === null ? '' : Math.round(value / 1000)}
        onChange={(next) => {
          onChange(typeof next === 'number' ? next * 1000 : null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onEnter?.();
        }}
      />
    </Group>
  );
}

const SETTING_DEFAULT = 'default';

export function TellMeEditor({ value, onChange, label }: EditorProps<TellMe | null>) {
  return (
    <SegmentedControl
      size="xs"
      aria-label={label}
      value={value ?? SETTING_DEFAULT}
      data={[
        { value: SETTING_DEFAULT, label: "Radar's setting" },
        ...Object.values(TellMe).map((tell) => ({ value: tell, label: TELL_ME_LABEL[tell] })),
      ]}
      onChange={(next) => {
        onChange(
          next === TellMe.Actionable
            ? TellMe.Actionable
            : next === TellMe.Every
              ? TellMe.Every
              : null,
        );
      }}
    />
  );
}
