import {
  hasChangeClassifier,
  JudgeDecision,
  MAX_WATCHPOINT_QUESTION_LENGTH,
  Watchpoint,
  WatchpointLinePattern,
  WatchpointCoverageState,
  WatchpointLoudness,
  type JudgeStatusDto,
  type WatchpointCoverage,
  type Watchpoint as WatchpointValue,
} from '@10db/contracts';
import {
  Alert,
  Button,
  Code,
  Box,
  Group,
  Input,
  Stack,
  Switch,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { DictatedTextInput, DictatedTextarea } from '../../conversation/dictated-field';
import { IconInfoCircle } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { useJudgeStatus } from '../../daemon/judge-queries';
import { SurfaceDrawer } from '../../shell/surface-drawer';
import { rungOf } from './watchpoint-ladder';
import { Fader, FaderLevel, FaderNames } from './watchpoint-fader';
import { lines } from './list-drafts';
import { PathMeanings } from './table-cells';
import { keyFor } from './watchpoint-lists';

interface Draft {
  readonly label: string;
  readonly why: string;
  readonly paths: string;
  readonly lines: string;
  readonly question: string;
  readonly guidance: string;
  readonly knowledge: string[];
  readonly loudness: WatchpointLoudness;
  readonly cardOnlyOnRisky: boolean;
}

const EMPTY: Draft = {
  label: '',
  why: '',
  paths: '',
  lines: '',
  question: '',
  guidance: '',
  knowledge: [],
  loudness: WatchpointLoudness.Show,
  cardOnlyOnRisky: false,
};

/** Why a watchpoint's question isn't asked now, or null while it is. */
function whyUnasked(judge: JudgeStatusDto | undefined): string | null {
  if (judge === undefined) return null;
  if (judge.off || !judge.config.enabled) return 'the judge is off';
  if (judge.account?.secretSet !== true) return 'no account can answer decisions';
  if (!judge.config.decisions[JudgeDecision.WatchpointQuestion].enabled)
    return 'the Watchpoint Question decision is off';
  return null;
}

function draftOf(watchpoint: WatchpointValue): Draft {
  return {
    label: watchpoint.label,
    why: watchpoint.why,
    paths: watchpoint.globs.join('\n'),
    lines: watchpoint.lines.join('\n'),
    question: watchpoint.question ?? '',
    guidance: watchpoint.guidance,
    knowledge: watchpoint.knowledge,
    loudness: watchpoint.loudness,
    cardOnlyOnRisky: watchpoint.cardOnlyOnRisky,
  };
}

/** What the watchpoint's paths and lines cover in the checkout: the count and up to five of the files. */
function CoveredFiles({ coverage }: { readonly coverage: WatchpointCoverage }) {
  if (coverage.state === WatchpointCoverageState.Counting)
    return (
      <Text size="xs" c="dimmed">
        Counting the files…
      </Text>
    );
  if (coverage.state === WatchpointCoverageState.Unreadable)
    return (
      <Text size="xs" c="dimmed">
        The files here could not be counted.
      </Text>
    );
  if (coverage.files === 0 && coverage.partial)
    return (
      <Text size="xs" c="dimmed">
        The files here could not be counted in full.
      </Text>
    );
  if (coverage.files === 0)
    return (
      <Text size="xs" c="dimmed">
        No files here
      </Text>
    );
  const rest = coverage.files - coverage.examples.length;
  return (
    <Stack gap={4} aria-label="Files this covers">
      <Text size="xs" c="dimmed">
        {`${coverage.asks ? 'Asks about' : 'Covers'} ${coverage.partial ? 'at least ' : ''}${String(coverage.files)} file${coverage.files === 1 ? '' : 's'} here`}
      </Text>
      <Group gap={6}>
        {coverage.examples.map((path) => (
          <Code key={path}>{path}</Code>
        ))}
        {rest > 0 ? (
          <Text size="xs" c="dimmed">
            {`+${String(rest)} more`}
          </Text>
        ) : null}
      </Group>
    </Stack>
  );
}

/**
 * A watchpoint to change, or a new one when `watchpoint` is null. Save hands the page the watchpoint, which the
 * page writes to its own list; an unchanged one saves nothing, unless the page says what saving it does.
 */
export function WatchpointDrawer({
  watchpoint,
  coverage,
  takenKeys,
  saving,
  problem,
  note,
  onUseDefault,
  onRemove,
  offUnavailable,
  onSave,
  onUnchangedSave,
  onClose,
  onDirty,
}: {
  readonly watchpoint: WatchpointValue | null;
  /** What it covers in the checkout, as last counted; none for a new watchpoint. */
  readonly coverage?: WatchpointCoverage | undefined;
  /** Every key in use, which a new watchpoint's key keeps apart from. */
  readonly takenKeys: ReadonlySet<string>;
  readonly saving: boolean;
  readonly problem: string | null;
  /** Said above the fields: where a save lands, when that is not where the watchpoint came from. */
  readonly note?: string;
  /** Drops the project's copy, so the watchpoint follows All Projects again; given only for a copy. */
  readonly onUseDefault?: () => void;
  /** Asks to remove the watchpoint; given only for one the page can remove. */
  readonly onRemove?: () => void;
  /** Why Off isn't a choice here, said in its stop's tooltip: Off is set from a row, in a project. */
  readonly offUnavailable: string;
  readonly onSave: (next: WatchpointValue) => void;
  /** Saves with nothing changed; given where that still does something, as for one that is off here. */
  readonly onUnchangedSave?: () => void;
  readonly onClose: () => void;
  readonly onDirty: (dirty: boolean) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() =>
    watchpoint === null ? EMPTY : draftOf(watchpoint),
  );
  const [invalid, setInvalid] = useState<string | null>(null);
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(watchpoint === null ? EMPTY : draftOf(watchpoint));
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  const change = (next: Partial<Draft>) => {
    setInvalid(null);
    setDraft((d) => ({ ...d, ...next }));
  };
  const unasked = whyUnasked(useJudgeStatus().data);
  const badPattern = lines(draft.lines).find((p) => !WatchpointLinePattern.safeParse(p).success);
  // The option is for a watchpoint whose change can be told apart (a migration, a contract), and means nothing at Show.
  const offersRisky =
    draft.loudness !== WatchpointLoudness.Show &&
    hasChangeClassifier({
      key: watchpoint?.key ?? keyFor(draft.label, takenKeys),
      starter: watchpoint?.starter ?? null,
      globs: lines(draft.paths),
    });
  const rung = rungOf(draft.loudness);
  const riskyLabel = `${rung?.label ?? ''} only risky changes`;
  const submit = () => {
    if (watchpoint !== null && !dirty) {
      (onUnchangedSave ?? onClose)();
      return;
    }
    const parsed = Watchpoint.safeParse({
      key: watchpoint?.key ?? keyFor(draft.label, takenKeys),
      label: draft.label.trim(),
      why: draft.why.trim(),
      globs: lines(draft.paths),
      lines: lines(draft.lines),
      question: draft.question.trim() === '' ? null : draft.question.trim(),
      guidance: draft.guidance.trim(),
      knowledge: draft.knowledge,
      loudness: draft.loudness,
      // A switch that isn't offered can't be left on.
      cardOnlyOnRisky: offersRisky && draft.cardOnlyOnRisky,
      starter: watchpoint?.starter ?? null,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = String(issue?.path[0] ?? 'Watchpoint');
      // A pattern that doesn't compile names the line, so the builder can find it.
      const at = field === 'lines' && typeof issue?.path[1] === 'number' ? issue.path[1] : null;
      const pattern = at === null ? '' : ` "${lines(draft.lines)[at] ?? ''}"`;
      setInvalid(
        `${field === 'lines' ? 'Lines' : field === 'question' ? 'Question' : field}${pattern}: ${issue?.message ?? 'is not valid'}`,
      );
      return;
    }
    onSave(parsed.data);
  };
  return (
    <SurfaceDrawer
      opened
      onClose={onClose}
      label={watchpoint === null ? 'New Watchpoint' : `Watchpoint ${watchpoint.label}`}
      title={watchpoint === null ? 'New Watchpoint' : watchpoint.label}
      footer={
        <>
          {onRemove === undefined || watchpoint === null ? null : (
            <Button variant="subtle" color="red" mr="auto" onClick={onRemove}>
              Remove Watchpoint
            </Button>
          )}
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={saving} onClick={submit}>
            {watchpoint === null ? 'Add Watchpoint' : 'Save Watchpoint'}
          </Button>
        </>
      }
    >
      <Stack gap="lg">
        {note === undefined ? null : (
          <Group justify="space-between" wrap="nowrap" gap="sm">
            <Text size="sm" c="dimmed">
              {note}
            </Text>
            {onUseDefault === undefined ? null : (
              <Button
                variant="default"
                size="compact-sm"
                loading={saving}
                style={{ flexShrink: 0 }}
                onClick={onUseDefault}
              >
                Use Default
              </Button>
            )}
          </Group>
        )}
        <Input.Wrapper label="When It Matches">
          <Box w={300} mt={6}>
            <Fader
              width={300}
              level={draft.loudness}
              risky={offersRisky && draft.cardOnlyOnRisky}
              ariaLabel="When the watchpoint matches"
              offGets=""
              unavailable={{ off: offUnavailable }}
              onPick={(level) => {
                if (level !== FaderLevel.Off) change({ loudness: level });
              }}
            />
            <FaderNames />
          </Box>
          <Text size="xs" c="dimmed" mt="sm">
            {rung?.gets}
          </Text>
        </Input.Wrapper>
        {offersRisky ? (
          <Switch
            size="md"
            label={
              <Group gap="xs" component="span" wrap="nowrap">
                {riskyLabel}
                <Tooltip
                  multiline
                  w={260}
                  label="Changes that only add, such as a new field or endpoint, are just listed in Updates."
                >
                  <IconInfoCircle size={16} aria-label={`About ${riskyLabel}`} />
                </Tooltip>
              </Group>
            }
            aria-label={riskyLabel}
            checked={draft.cardOnlyOnRisky}
            onChange={(e) => {
              change({ cardOnlyOnRisky: e.currentTarget.checked });
            }}
          />
        ) : null}
        <TextInput
          label="Name"
          aria-label="Watchpoint name"
          placeholder="Migrations"
          data-autofocus
          value={draft.label}
          onChange={(e) => {
            change({ label: e.currentTarget.value });
          }}
        />
        <DictatedTextarea
          label="Why It Matters"
          aria-label="Why the watchpoint matters"
          autosize
          minRows={2}
          value={draft.why}
          onChange={(e) => {
            change({ why: e.currentTarget.value });
          }}
        />
        <Stack gap={6}>
          <Textarea
            label="Matches These Paths"
            aria-label="Watchpoint paths"
            placeholder={'**/migrations/**\n.claude/**'}
            description="One pattern per line. A task whose changes touch one of these is shown to you."
            autosize
            minRows={3}
            styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
            value={draft.paths}
            onChange={(e) => {
              change({ paths: e.currentTarget.value });
            }}
          />
          <PathMeanings paths={lines(draft.paths)} />
          {coverage === undefined ? null : <CoveredFiles coverage={coverage} />}
        </Stack>
        <Textarea
          label="Lines"
          aria-label="Watchpoint line patterns"
          placeholder="One pattern per line"
          description="Optional. Only files whose added or removed lines match one of these count. Case-insensitive."
          autosize
          minRows={2}
          styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
          value={draft.lines}
          error={badPattern === undefined ? undefined : `"${badPattern}" is not a valid pattern`}
          onChange={(e) => {
            change({ lines: e.currentTarget.value });
          }}
        />
        <Stack gap={6}>
          <DictatedTextInput
            label="Question"
            aria-label="Watchpoint question"
            description="Optional. A yes or no 10db's judge asks of the files these paths cover that no line settled. With a question and no lines, the paths alone match nothing. For now the answer is only logged, in Settings › Decisions."
            maxLength={MAX_WATCHPOINT_QUESTION_LENGTH}
            value={draft.question}
            onChange={(e) => {
              change({ question: e.currentTarget.value });
            }}
          />
          {unasked === null ? null : (
            <Text size="xs" c="dimmed">
              {`Judge questions aren't checked: ${unasked}.`}
            </Text>
          )}
        </Stack>
        <DictatedTextarea
          label="What to Check"
          aria-label="What to check"
          description="The agent reads it before it builds, and the reviewer checks the change against it."
          autosize
          minRows={3}
          value={draft.guidance}
          onChange={(e) => {
            change({ guidance: e.currentTarget.value });
          }}
        />
        <TagsInput
          label="Knowledge"
          aria-label="Watchpoint knowledge topics"
          description="Optional. Topic keys from your Knowledge, such as ui or auth. The current principles under each, newest first and at most five, are given with What to Check in the agent's and reviewer's briefs. A watchpoint with a question and no lines gives them as guidance only, with no reasons asked for."
          maxTags={8}
          value={draft.knowledge}
          onChange={(knowledge) => {
            change({ knowledge });
          }}
        />
        {invalid ? (
          <Alert color="red" title="Check the watchpoint">
            {invalid}
          </Alert>
        ) : null}
        {problem ? (
          <Alert color="red" title="Couldn't save the watchpoint">
            {problem}
          </Alert>
        ) : null}
      </Stack>
    </SurfaceDrawer>
  );
}
