import {
  PRECEDENT_CARD_DETAIL,
  PRECEDENT_CHOICE_EFFECTS,
  PRECEDENT_CHOICE_LABELS,
  PRECEDENT_LIMIT_PROMISE,
  PRECEDENT_NOTHING_SKIPPED,
  PrecedentChoice,
  PrecedentKind,
  ProjectId,
  type InboxItemDto,
  type PrecedentAnswer,
  type PrecedentOfferDto,
} from '@10db/contracts';
import { Alert, Box, Code, Paper, SegmentedControl, Stack, Text, TextInput } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { useAnswerPrecedents, usePrecedents } from '../../daemon/trust-queries';
import { GRANT_LIMIT_LABELS, PRECEDENT_SCOPE_LABELS } from '../settings/trust-rows';
import { ShowAllFold } from '../../shell/show-all-fold';
import { CardActions } from './card-actions';
import { CardSurface } from './card-surface';
import { KEYS_IGNORE_ATTRIBUTE } from './use-inbox-keys';

/** What the builder picks for one kind; Later leaves it on the card. */
const KindAnswer = {
  Approve: PRECEDENT_CHOICE_LABELS[PrecedentChoice.Approve],
  KeepSkipping: PRECEDENT_CHOICE_LABELS[PrecedentChoice.KeepSkipping],
  Report: PRECEDENT_CHOICE_LABELS[PrecedentChoice.Report],
  Later: 'Later',
} as const;
type KindAnswer = (typeof KindAnswer)[keyof typeof KindAnswer];

const PICKS: readonly KindAnswer[] = [
  KindAnswer.Approve,
  KindAnswer.KeepSkipping,
  KindAnswer.Report,
  KindAnswer.Later,
];

/** The answer a pick sends; Later sends none. */
function choiceOf(pick: KindAnswer): PrecedentChoice | null {
  switch (pick) {
    case KindAnswer.Approve:
      return PrecedentChoice.Approve;
    case KindAnswer.KeepSkipping:
      return PrecedentChoice.KeepSkipping;
    case KindAnswer.Report:
      return PrecedentChoice.Report;
    case KindAnswer.Later:
      return null;
  }
}

/** Whether a card is a project's proposal of standing approvals. */
export function isPrecedentCard(item: InboxItemDto): boolean {
  return ProjectId.safeParse(item.detail?.[PRECEDENT_CARD_DETAIL]).success;
}

const entryKey = (c: Pick<PrecedentOfferDto, 'programKey' | 'scope'>): string =>
  JSON.stringify([c.programKey, c.scope]);

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** Every kind starts on the answer 10db recommends for it. */
const recommended = (c: PrecedentOfferDto): KindAnswer => PRECEDENT_CHOICE_LABELS[c.advice.choice];

/** The report Report copies: the pattern, what it runs, the calls and the judge's worry, as plain text. */
function reportOf(c: PrecedentOfferDto): string {
  return [
    `Standing approval candidate: ${JSON.stringify(c.programKey)} (${PRECEDENT_SCOPE_LABELS[c.scope]})`,
    `${String(c.skips)} skips, ${String(c.runCount)} runs, ${String(c.taskCount)} tasks`,
    c.topWorry === null
      ? "The judge's top worry: none read"
      : `The judge's top worry: ${GRANT_LIMIT_LABELS[c.topWorry.limit]}, ${String(Math.round(c.topWorry.p * 100))}%`,
    `What it runs: ${c.runs ?? "10db can't read what this runs"}`,
    'Calls:',
    ...c.examples.map((call) => `- ${JSON.stringify(call)}`),
  ].join('\n');
}

/** The agent's text, shown as text and folded when long. */
function Folded({ children }: { readonly children: string }) {
  return (
    <ShowAllFold maxHeight={120}>
      <Code block style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {children}
      </Code>
    </ShowAllFold>
  );
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <Stack gap={2}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {children}
    </Stack>
  );
}

function KindEntry({
  candidate,
  pick,
  kind,
  onPick,
  onKind,
  answeredInBar,
}: {
  readonly candidate: PrecedentOfferDto;
  readonly pick: KindAnswer;
  readonly kind: string;
  readonly onPick: (pick: KindAnswer) => void;
  readonly onKind: (kind: string) => void;
  /** The card's only kind: its answers are the bar's buttons, so the entry draws no choice of its own. */
  readonly answeredInBar: boolean;
}) {
  const parsed = PrecedentKind.safeParse(kind);
  const worry = candidate.topWorry;
  const advice = (
    <Text size="sm">
      10db recommends{' '}
      <Text span inherit fw={600}>
        {recommended(candidate)}
      </Text>
      . {candidate.advice.reason}
    </Text>
  );
  return (
    <Paper withBorder p="sm" radius="md">
      <Stack gap="sm">
        <Text size="sm" fw={600} style={{ overflowWrap: 'anywhere' }}>
          {candidate.does}
        </Text>
        {candidate.stoppedAtLimit.length === 0 ? (
          advice
        ) : (
          <Alert color="yellow" variant="light">
            {advice}
          </Alert>
        )}
        {candidate.skips === 0 ? <Text size="sm">{PRECEDENT_NOTHING_SKIPPED}</Text> : null}
        {answeredInBar ? null : (
          <SegmentedControl
            aria-label={`Answer for ${kind}`}
            size="xs"
            style={{ alignSelf: 'flex-start' }}
            value={pick}
            data={[...PICKS]}
            onChange={(value) => {
              const next = PICKS.find((p) => p === value);
              if (next !== undefined) onPick(next);
            }}
          />
        )}
        <TextInput
          label="Kind"
          description="One line every judge reads."
          value={kind}
          error={parsed.success ? null : parsed.error.issues[0]?.message}
          onChange={(e) => {
            onKind(e.currentTarget.value);
          }}
        />
        <Fact label="What it runs">
          {candidate.runs === null ? (
            <Text size="sm">10db can&apos;t read what this runs</Text>
          ) : (
            <Folded>{candidate.runs}</Folded>
          )}
        </Fact>
        {candidate.examples.length === 0 ? null : (
          <Fact label="Calls">
            <Stack gap={4}>
              {candidate.examples.map((call, index) => (
                <Code
                  key={index}
                  block
                  style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                >
                  {call}
                </Code>
              ))}
            </Stack>
          </Fact>
        )}
        <Text size="sm" c="dimmed">
          {PRECEDENT_SCOPE_LABELS[candidate.scope]}
          {' · '}
          {`${String(candidate.skips)} ${plural(candidate.skips, 'skip', 'skips')}, ${String(candidate.runCount)} ${plural(candidate.runCount, 'run', 'runs')}, ${String(candidate.taskCount)} ${plural(candidate.taskCount, 'task', 'tasks')}`}
          {worry === null
            ? ''
            : ` · Top worry: ${GRANT_LIMIT_LABELS[worry.limit]}, ${String(Math.round(worry.p * 100))}%`}
        </Text>
      </Stack>
    </Paper>
  );
}

/** What each answer does, said once above the kinds. */
function Answers({ later }: { readonly later: boolean }) {
  const effects = [
    ...Object.values(PrecedentChoice).map((choice) => ({
      label: PRECEDENT_CHOICE_LABELS[choice],
      effect: PRECEDENT_CHOICE_EFFECTS[choice],
    })),
    ...(later ? [{ label: KindAnswer.Later, effect: 'Leaves the kind on this card.' }] : []),
  ];
  return (
    <Stack gap={4}>
      {effects.map(({ label, effect }) => (
        <Text key={label} size="sm">
          <Text span inherit fw={600}>
            {label}:
          </Text>{' '}
          {effect}
        </Text>
      ))}
      <Text size="sm">{PRECEDENT_LIMIT_PROMISE}</Text>
    </Stack>
  );
}

/**
 * A project's proposal of standing approvals: one entry per kind of command 10db's judge keeps doubting, each
 * saying what the command does and the answer 10db recommends, and answered Approve, Keep Skipping, Report or
 * Later. With one kind, Approve, Keep Skipping and Report are the bar's buttons, the recommended one filled, and
 * Later is leaving the card. With several, each kind starts on the recommended choice and one Save Answers sends
 * every kind not on Later. The daemon rewords or resolves the card in the same write. Answered with its own
 * buttons, never an Inbox key.
 */
export function PrecedentCard({
  item,
  header,
  framed = true,
}: {
  readonly item: InboxItemDto;
  readonly header: ReactNode;
  readonly framed?: boolean;
}) {
  const precedents = usePrecedents(item.projectId);
  const answer = useAnswerPrecedents(item.projectId);
  const [picks, setPicks] = useState<Readonly<Record<string, KindAnswer>>>({});
  const [kinds, setKinds] = useState<Readonly<Record<string, string>>>({});
  const candidates = precedents.data?.candidates ?? [];
  const pickOf = (c: PrecedentOfferDto): KindAnswer => picks[entryKey(c)] ?? recommended(c);
  const kindOf = (c: PrecedentOfferDto): string => kinds[entryKey(c)] ?? c.kind;
  const chosen = candidates.filter((c) => pickOf(c) !== KindAnswer.Later);
  const invalid = chosen.some((c) => !PrecedentKind.safeParse(kindOf(c)).success);
  const only = candidates.length === 1 ? candidates[0] : undefined;
  const onlyInvalid = only !== undefined && !PrecedentKind.safeParse(kindOf(only)).success;

  /** Sends `answerOf` for every kind it doesn't leave on Later. */
  const send = (answerOf: (c: PrecedentOfferDto) => KindAnswer): void => {
    const sent = candidates.filter((c) => answerOf(c) !== KindAnswer.Later);
    const reports = sent.filter((c) => answerOf(c) === KindAnswer.Report).map(reportOf);
    if (reports.length > 0) {
      // The copy is a courtesy: a clipboard that refuses never stops the answer.
      void navigator.clipboard.writeText(reports.join('\n\n')).catch(() => undefined);
    }
    const body: PrecedentAnswer = {
      kinds: sent.flatMap((c) => {
        const choice = choiceOf(answerOf(c));
        return choice === null
          ? []
          : [
              {
                programKey: c.programKey,
                scope: c.scope,
                choice,
                kind: PrecedentKind.parse(kindOf(c)),
              },
            ];
      }),
    };
    answer.mutate(body);
  };

  /** One kind: its answers are the bar's buttons, and Later is leaving the card as it is. */
  const barButton = (pick: KindAnswer) => ({
    label: pick,
    loading: answer.isPending,
    disabled: onlyInvalid,
    onClick: () => {
      send(() => pick);
    },
  });

  const skips = candidates.reduce((sum, c) => sum + c.skips, 0);
  const runs = candidates.reduce((sum, c) => sum + c.runCount, 0);
  return (
    <CardSurface framed={framed} selected>
      <Box {...{ [KEYS_IGNORE_ATTRIBUTE]: true }} style={{ flex: 1 }}>
        <Stack gap="md">
          {header}
          {precedents.isError ? <Alert color="red">{precedents.error.message}</Alert> : null}
          {precedents.data === undefined ? null : candidates.length === 0 ? (
            <Text size="sm" c="dimmed">
              Nothing is left to make routine.
            </Text>
          ) : (
            <>
              {skips === 0 ? null : (
                <Text size="sm">
                  {`10db's judge wasn't sure about these commands: ${String(skips)} skipped ${plural(skips, 'call', 'calls')} in ${String(runs)} ${plural(runs, 'run', 'runs')}.`}
                </Text>
              )}
              <Answers later={only === undefined} />
              {candidates.map((candidate) => (
                <KindEntry
                  key={entryKey(candidate)}
                  candidate={candidate}
                  pick={pickOf(candidate)}
                  kind={kindOf(candidate)}
                  onPick={(pick) => {
                    setPicks((saved) => ({ ...saved, [entryKey(candidate)]: pick }));
                  }}
                  onKind={(kind) => {
                    setKinds((saved) => ({ ...saved, [entryKey(candidate)]: kind }));
                  }}
                  answeredInBar={only !== undefined}
                />
              ))}
            </>
          )}
        </Stack>
      </Box>
      {only === undefined ? (
        <CardActions
          framed={framed}
          error={answer.isError ? answer.error.message : null}
          primary={{
            label: 'Save Answers',
            loading: answer.isPending,
            disabled: chosen.length === 0 || invalid,
            onClick: () => {
              send(pickOf);
            },
          }}
        />
      ) : (
        <CardActions
          framed={framed}
          error={answer.isError ? answer.error.message : null}
          secondary={[KindAnswer.Approve, KindAnswer.KeepSkipping, KindAnswer.Report]
            .filter((pick) => pick !== recommended(only))
            .map(barButton)}
          primary={barButton(recommended(only))}
        />
      )}
    </CardSurface>
  );
}
