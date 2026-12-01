import {
  ReleaseCheck,
  ReleaseLevel,
  ReleaseSource,
  TopicEvery,
  type TopicRhythm,
} from '@10db/contracts';
import {
  Group,
  Input,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { rhythmFor } from './brief-values';
import { WEEKDAY_OPTIONS } from './topic-words';

const TIMED_OPTIONS = [
  { value: TopicEvery.Daily, label: 'Daily' },
  { value: TopicEvery.Weekly, label: 'Weekly' },
  { value: TopicEvery.TwoWeeks, label: 'Every two weeks' },
  { value: TopicEvery.Monthly, label: 'Monthly' },
];

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

type TimedEvery = (typeof TIMED_OPTIONS)[number]['value'];
type ReleaseRhythm = Extract<TopicRhythm, { readonly every: typeof TopicEvery.OnRelease }>;

function timedEvery(value: string | null): TimedEvery | null {
  return TIMED_OPTIONS.find((o) => o.value === value)?.value ?? null;
}

interface FieldProps {
  readonly rhythm: TopicRhythm | null;
  /** The rhythm changed; `commit` says the change is whole (a pick) and a draft may save it now. */
  readonly onChange: (next: TopicRhythm, commit: boolean) => void;
  readonly onLeave: () => void;
  readonly error: string | undefined;
}

function TimeField({
  time,
  onTime,
  onLeave,
}: {
  readonly time: string;
  readonly onTime: (time: string) => void;
  readonly onLeave: () => void;
}) {
  return (
    <TextInput
      aria-label="Time of day"
      type="time"
      size="sm"
      w={110}
      value={time}
      onChange={(event) => {
        if (TIME_OF_DAY.test(event.currentTarget.value)) onTime(event.currentTarget.value);
      }}
      onBlur={onLeave}
    />
  );
}

function ScheduleFields({
  rhythm,
  onChange,
  onLeave,
}: Omit<FieldProps, 'rhythm' | 'error'> & {
  readonly rhythm: Exclude<TopicRhythm, ReleaseRhythm>;
}) {
  const weekly = rhythm.every === TopicEvery.Weekly || rhythm.every === TopicEvery.TwoWeeks;
  return (
    <Input.Wrapper label="Runs">
      <Group gap="xs" wrap="wrap" align="center" role="group" aria-label="Schedule" mt={4}>
        <Select
          aria-label="How often"
          size="sm"
          w={170}
          allowDeselect={false}
          data={TIMED_OPTIONS}
          value={rhythm.every}
          onChange={(next) => {
            const every = timedEvery(next);
            if (every !== null) onChange(rhythmFor(every, rhythm), true);
          }}
        />
        {weekly ? (
          <Select
            aria-label="Day of the week"
            size="sm"
            w={140}
            allowDeselect={false}
            data={WEEKDAY_OPTIONS}
            value={String(rhythm.weekday ?? 1)}
            onChange={(next) => {
              if (next !== null) onChange({ ...rhythm, weekday: Number(next) }, true);
            }}
          />
        ) : null}
        {rhythm.every === TopicEvery.Monthly ? (
          <NumberInput
            aria-label="Day of the month"
            size="sm"
            w={110}
            min={1}
            max={31}
            allowDecimal={false}
            prefix="Day "
            value={rhythm.dayOfMonth ?? 1}
            onChange={(next) => {
              if (typeof next === 'number') onChange({ ...rhythm, dayOfMonth: next }, false);
            }}
            onBlur={onLeave}
          />
        ) : null}
        <Text size="sm" c="dimmed">
          at
        </Text>
        <TimeField
          time={rhythm.time}
          onTime={(time) => {
            onChange({ ...rhythm, time }, false);
          }}
          onLeave={onLeave}
        />
      </Group>
    </Input.Wrapper>
  );
}

function ReleaseFields({
  rhythm,
  onChange,
  onLeave,
}: Omit<FieldProps, 'rhythm' | 'error'> & { readonly rhythm: ReleaseRhythm }) {
  const watched = rhythm.release;
  return (
    <Stack gap="md">
      <Input.Wrapper
        label="Watch"
        description="Runs only when a new version has shipped since the last run, and covers every version in between."
      >
        <Group gap="xs" wrap="nowrap" mt={4}>
          <Select
            size="sm"
            w={110}
            aria-label="Release source"
            allowDeselect={false}
            data={[
              { value: ReleaseSource.Github, label: 'GitHub' },
              { value: ReleaseSource.Npm, label: 'npm' },
            ]}
            value={watched.source}
            onChange={(next) => {
              const source = Object.values(ReleaseSource).find((v) => v === next);
              if (source !== undefined)
                onChange({ ...rhythm, release: { ...watched, source } }, true);
            }}
          />
          <TextInput
            aria-label="Release name"
            size="sm"
            flex={1}
            miw={0}
            placeholder={
              watched.source === ReleaseSource.Github ? 'owner/repo' : 'package or @scope/name'
            }
            value={watched.name}
            onChange={(event) => {
              onChange(
                { ...rhythm, release: { ...watched, name: event.currentTarget.value } },
                false,
              );
            }}
            onBlur={onLeave}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onLeave();
            }}
          />
        </Group>
      </Input.Wrapper>
      <Input.Wrapper label="Check">
        <Group gap="xs" wrap="wrap" align="center" mt={4}>
          <Select
            size="sm"
            w={110}
            aria-label="Check"
            allowDeselect={false}
            data={[
              { value: ReleaseCheck.Daily, label: 'Daily' },
              { value: ReleaseCheck.Weekly, label: 'Weekly' },
            ]}
            value={rhythm.check}
            onChange={(next) => {
              const check = Object.values(ReleaseCheck).find((v) => v === next);
              if (check !== undefined)
                onChange({ ...rhythm, check, weekday: rhythm.weekday ?? 1 }, true);
            }}
          />
          {rhythm.check === ReleaseCheck.Weekly ? (
            <Select
              aria-label="Day of the week"
              size="sm"
              w={140}
              allowDeselect={false}
              data={WEEKDAY_OPTIONS}
              value={String(rhythm.weekday ?? 1)}
              onChange={(next) => {
                if (next !== null) onChange({ ...rhythm, weekday: Number(next) }, true);
              }}
            />
          ) : null}
          <Text size="sm" c="dimmed">
            at
          </Text>
          <TimeField
            time={rhythm.time}
            onTime={(time) => {
              onChange({ ...rhythm, time }, false);
            }}
            onLeave={onLeave}
          />
        </Group>
      </Input.Wrapper>
      <Input.Wrapper label="Count">
        <Select
          mt={4}
          size="sm"
          w={200}
          aria-label="Count"
          allowDeselect={false}
          data={[
            { value: ReleaseLevel.Any, label: 'Any release' },
            { value: ReleaseLevel.Minor, label: 'Minor or bigger' },
            { value: ReleaseLevel.Major, label: 'Major only' },
          ]}
          value={watched.level}
          onChange={(next) => {
            const level = Object.values(ReleaseLevel).find((v) => v === next);
            if (level !== undefined) onChange({ ...rhythm, release: { ...watched, level } }, true);
          }}
        />
      </Input.Wrapper>
    </Stack>
  );
}

/** When a topic runs: on a schedule, or when a release ships. */
export function RhythmFields({ rhythm, onChange, onLeave, error }: FieldProps) {
  const current = rhythm ?? rhythmFor(TopicEvery.Weekly, null);
  return (
    <Stack gap="md">
      <SegmentedControl
        size="sm"
        aria-label="When it runs"
        style={{ alignSelf: 'flex-start' }}
        value={current.every === TopicEvery.OnRelease ? 'release' : 'schedule'}
        data={[
          { value: 'schedule', label: 'On a schedule' },
          { value: 'release', label: 'When a release ships' },
        ]}
        onChange={(next) => {
          const isRelease = current.every === TopicEvery.OnRelease;
          if (next === 'release' && !isRelease)
            onChange(rhythmFor(TopicEvery.OnRelease, current), true);
          if (next === 'schedule' && isRelease)
            onChange(rhythmFor(TopicEvery.Weekly, current), true);
        }}
      />
      {current.every === TopicEvery.OnRelease ? (
        <ReleaseFields rhythm={current} onChange={onChange} onLeave={onLeave} />
      ) : (
        <ScheduleFields rhythm={current} onChange={onChange} onLeave={onLeave} />
      )}
      {error === undefined ? null : (
        <Text size="xs" c="red" role="alert">
          {error}
        </Text>
      )}
    </Stack>
  );
}
