import {
  EvalBarChoice,
  EvalCaseVerdict,
  EvalCheckKind,
  EvalPick,
  MAX_NEW_EVAL_CASES,
  type EvalSuggestedCase,
  type ModelRowDto,
} from '@10db/contracts';
import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Group,
  MultiSelect,
  NumberInput,
  Radio,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Textarea,
  Tooltip,
  type ComboboxItem,
} from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { CreateButton } from '../../shell/create-button';
import { formatCost, formatScore } from '../settings/model-format';
import {
  BAR_HELP,
  BAR_LABEL,
  BEHAVIOR_MAX,
  CHECK_LABEL,
  GOAL_MAX,
  MIN_CASES,
  cleanModelId,
  completeCases,
  draftCase,
  markedAnswers,
  type DraftCase,
  type EvalDraft,
  type NewEvalPrefill,
} from './new-eval-draft';
import { SuggestButton, type Suggestions } from './new-eval-suggest';

/** A step's state and the way to change it. */
export interface StepProps {
  readonly draft: EvalDraft;
  readonly change: (patch: Partial<EvalDraft>) => void;
}

/** The "why we ask" line under a step's question. */
function Why({ children }: { readonly children: ReactNode }) {
  return (
    <Text size="sm" c="dimmed">
      {children}
    </Text>
  );
}

/** A suggestion the builder has not accepted yet: the text shown, with Use This and Dismiss. */
function Proposal({
  children,
  onUse,
  onDismiss,
  blocked = null,
}: {
  readonly children: ReactNode;
  /** Why Use This is shut, when it is. */
  readonly blocked?: string | null;
  readonly onUse: () => void;
  readonly onDismiss: () => void;
}) {
  return (
    <Box
      p="sm"
      style={{
        border: '1px solid var(--mantine-color-default-border)',
        borderRadius: 'var(--mantine-radius-md)',
      }}
    >
      <Stack gap="xs">
        {children}
        <Group gap="xs">
          <Tooltip label={blocked} disabled={blocked === null} withArrow>
            <span>
              <Button size="compact-xs" disabled={blocked !== null} onClick={onUse}>
                Use This
              </Button>
            </span>
          </Tooltip>
          <Button size="compact-xs" variant="default" onClick={onDismiss}>
            Dismiss
          </Button>
        </Group>
      </Stack>
    </Box>
  );
}

export function GoalStep({
  draft,
  change,
  suggestions,
  onSuggest,
}: StepProps & {
  readonly suggestions: Suggestions;
  /** Opens the suggested evals instead of writing one from nothing. */
  readonly onSuggest: (() => void) | undefined;
}) {
  const blank = draft.goal.trim() === '' && draft.name.trim() === '' && draft.cases.length === 0;
  const [better, setBetter] = useState<string | null>(null);
  const tighten = async (): Promise<void> => {
    const answer = await suggestions.ask({ kind: 'tighten', behavior: draft.goal.trim() });
    if (answer?.kind === 'tighten') setBetter(answer.behavior);
  };
  return (
    <Stack gap="md">
      <div>
        <Text fw={600}>What should it do well?</Text>
        <Why>
          Pick one behavior, not the whole app, and say it so anyone could check it. “Works well”
          can’t be checked; “never makes up a tracking number” can.
        </Why>
      </div>
      <Stack gap="xs">
        <Textarea
          label="In one sentence, what should it do?"
          placeholder="When a customer asks where an order is, it replies with the status from the order data and never makes up a tracking number."
          autosize
          minRows={2}
          maxRows={6}
          maxLength={GOAL_MAX}
          value={draft.goal}
          onChange={(e) => {
            change({ goal: e.currentTarget.value });
          }}
        />
        {suggestions.available ? (
          <Group>
            <SuggestButton
              label="Tighten This"
              busy={suggestions.busy}
              disabled={draft.goal.trim() === ''}
              onClick={() => void tighten()}
            />
          </Group>
        ) : null}
      </Stack>
      {better === null ? null : (
        <Proposal
          onUse={() => {
            change({ goal: better });
            setBetter(null);
          }}
          onDismiss={() => {
            setBetter(null);
          }}
        >
          <Text size="xs" c="dimmed">
            Before
          </Text>
          <Text size="sm">{draft.goal}</Text>
          <Text size="xs" c="dimmed">
            After
          </Text>
          <Text size="sm">{better}</Text>
        </Proposal>
      )}
      <TextInput
        label="Short name"
        description="It names the task and the eval."
        placeholder="Order status replies"
        maxLength={BEHAVIOR_MAX}
        value={draft.name}
        onChange={(e) => {
          change({ name: e.currentTarget.value });
        }}
      />
      {onSuggest === undefined || !suggestions.available ? null : (
        // It starts over, so it goes once there is something to lose; its place stays, so nothing jumps.
        <Text size="sm" style={{ visibility: blank ? 'visible' : 'hidden' }}>
          Not sure where to start?{' '}
          <Anchor component="button" type="button" size="sm" onClick={onSuggest}>
            See what 10db suggests
          </Anchor>
        </Text>
      )}
    </Stack>
  );
}

/** One example: what goes in, what a good answer does, and a real answer to mark when there is one. */
function CaseRow({
  index,
  row,
  onChange,
  onRemove,
}: {
  readonly index: number;
  readonly row: DraftCase;
  readonly onChange: (patch: Partial<DraftCase>) => void;
  readonly onRemove: () => void;
}) {
  const place = `Example ${String(index + 1)}`;
  const mark = (verdict: EvalCaseVerdict, color: string, label: string) => (
    <Button
      size="xs"
      variant={row.verdict === verdict ? 'light' : 'default'}
      {...(row.verdict === verdict ? { color } : {})}
      aria-pressed={row.verdict === verdict}
      onClick={() => {
        onChange({ verdict: row.verdict === verdict ? null : verdict });
      }}
    >
      {label}
    </Button>
  );
  return (
    <Stack
      gap="xs"
      p="sm"
      role="group"
      aria-label={place}
      style={{
        border: '1px solid var(--mantine-color-default-border)',
        borderRadius: 'var(--mantine-radius-md)',
      }}
    >
      <Group justify="space-between" wrap="nowrap">
        <Text size="xs" c="dimmed">
          {place}
        </Text>
        <ActionIcon
          variant="subtle"
          color="gray"
          size="sm"
          aria-label={`Remove example ${String(index + 1)}`}
          onClick={onRemove}
        >
          <IconX size={14} />
        </ActionIcon>
      </Group>
      <Textarea
        label="What goes in"
        placeholder="Where is my order 4412?"
        autosize
        minRows={1}
        maxRows={4}
        maxLength={1000}
        value={row.input}
        onChange={(e) => {
          onChange({ input: e.currentTarget.value });
        }}
      />
      <Textarea
        label="What a good answer does"
        placeholder="Says it shipped on Tuesday, as the order data does"
        autosize
        minRows={1}
        maxRows={4}
        maxLength={600}
        value={row.expected}
        onChange={(e) => {
          onChange({ expected: e.currentTarget.value });
        }}
      />
      {row.answer === null ? (
        <Group>
          <Button
            size="compact-xs"
            variant="subtle"
            onClick={() => {
              onChange({ answer: '' });
            }}
          >
            Add a Real Answer
          </Button>
        </Group>
      ) : (
        <Stack gap="xs">
          <Textarea
            label="What it really answered"
            placeholder="Paste an answer you have seen, a wrong one above all"
            autosize
            minRows={1}
            maxRows={6}
            maxLength={2000}
            value={row.answer}
            onChange={(e) => {
              onChange({ answer: e.currentTarget.value });
            }}
          />
          <Group gap="xs">
            <Button.Group>
              {mark(EvalCaseVerdict.Good, 'green', 'Good')}
              {mark(EvalCaseVerdict.Bad, 'red', 'Bad')}
            </Button.Group>
            <Button
              size="xs"
              variant="subtle"
              color="gray"
              onClick={() => {
                onChange({ answer: null, verdict: null });
              }}
            >
              Leave It Out
            </Button>
          </Group>
        </Stack>
      )}
    </Stack>
  );
}

/** How the examples stand and what would make them stronger, in one line. */
function examplesNote(draft: EvalDraft): string {
  const have = completeCases(draft).length;
  if (have < MIN_CASES) return `${String(have)} of ${String(MIN_CASES)} to start.`;
  if (markedAnswers(draft).every((c) => c.verdict !== EvalCaseVerdict.Bad))
    return `${String(have)} ready. One it really got wrong makes the eval much sharper: add its answer and mark it Bad.`;
  return `${String(have)} ready. The agent adds more in the same spirit; 20 or so is a solid eval.`;
}

export function ExamplesStep({
  draft,
  change,
  suggestions,
}: StepProps & { readonly suggestions: Suggestions }) {
  const [proposed, setProposed] = useState<readonly EvalSuggestedCase[]>([]);
  const add = (row: DraftCase): void => {
    change({ cases: [...draft.cases, row] });
  };
  const suggest = async (): Promise<void> => {
    const answer = await suggestions.ask({
      kind: 'cases',
      behavior: draft.goal.trim(),
      cases: draft.cases
        .filter((c) => c.input.trim() !== '')
        .map((c) => ({ input: c.input, expected: c.expected })),
    });
    if (answer?.kind === 'cases') setProposed(answer.cases);
  };
  const drop = (row: EvalSuggestedCase): void => {
    setProposed((now) => now.filter((x) => x !== row));
  };
  return (
    <Stack gap="sm">
      <div>
        <Text fw={600}>Show it what good looks like</Text>
        <Why>
          Start with things that have really gone wrong, then a typical one, then one where the
          right answer is to say no or leave a blank.
        </Why>
      </div>
      {draft.cases.map((row, index) => (
        <CaseRow
          key={row.id}
          index={index}
          row={row}
          onChange={(patch) => {
            change({ cases: draft.cases.map((c) => (c.id === row.id ? { ...c, ...patch } : c)) });
          }}
          onRemove={() => {
            change({ cases: draft.cases.filter((c) => c.id !== row.id) });
          }}
        />
      ))}
      {draft.cases.length >= MAX_NEW_EVAL_CASES ? null : (
        <CreateButton
          label="Add Example"
          onClick={() => {
            add(draftCase());
          }}
        />
      )}
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Text size="xs" c="dimmed">
          {examplesNote(draft)}
        </Text>
        {suggestions.available ? (
          <div style={{ flex: 'none' }}>
            <SuggestButton
              label="Suggest Cases"
              busy={suggestions.busy}
              disabled={draft.goal.trim() === ''}
              onClick={() => void suggest()}
            />
          </div>
        ) : null}
      </Group>
      {proposed.map((row) => (
        <Proposal
          key={row.input}
          blocked={
            draft.cases.length >= MAX_NEW_EVAL_CASES
              ? `The list is full at ${String(MAX_NEW_EVAL_CASES)} examples.`
              : null
          }
          onUse={() => {
            add(draftCase(row));
            drop(row);
          }}
          onDismiss={() => {
            drop(row);
          }}
        >
          <div>
            <Text size="sm" fw={500}>
              {row.input}
            </Text>
            <Text size="sm">{row.expected}</Text>
            {row.reason === '' ? null : (
              <Text size="xs" c="dimmed" mt={2}>
                {row.reason}
              </Text>
            )}
          </div>
        </Proposal>
      ))}
    </Stack>
  );
}

/** The fewest marked real answers a judge is worth checking against. */
const JUDGE_ANSWERS = 2;

const CHECK_HELP = {
  [EvalCheckKind.Rule]:
    'An exact answer, a “contains” or “doesn’t contain”, or a command that passes. Cheapest and most reliable.',
  [EvalCheckKind.Judge]:
    'An AI reads each result, for tone or meaning a rule can’t see. The agent first checks that it agrees with the real answers you marked.',
  [EvalCheckKind.Review]:
    'The agent leaves a short list of results for you to read, with no automatic grade.',
} as const satisfies Record<EvalCheckKind, string>;

const CHECK_ORDER = [EvalCheckKind.Rule, EvalCheckKind.Judge, EvalCheckKind.Review] as const;
const BAR_ORDER = [
  EvalBarChoice.EveryTime,
  EvalBarChoice.NineInTen,
  EvalBarChoice.SevenInTen,
] as const;

export function CheckingStep({
  draft,
  change,
  suggestions,
}: StepProps & { readonly suggestions: Suggestions }) {
  const [proposal, setProposal] = useState<{
    readonly check: EvalCheckKind;
    readonly rule: string;
  } | null>(null);
  const suggest = async (): Promise<void> => {
    const answer = await suggestions.ask({
      kind: 'check',
      behavior: draft.goal.trim(),
      cases: completeCases(draft).map((c) => ({ input: c.input, expected: c.expected })),
    });
    if (answer?.kind === 'check') setProposal({ check: answer.check, rule: answer.rule });
  };
  return (
    <Stack gap="sm">
      <Text fw={600}>How do we tell good from bad?</Text>
      <Why>
        A rule is cheap and exact, so use one when you can. Keep it pass or fail; a 1 to 5 score is
        harder to trust.
      </Why>
      <Radio.Group
        value={draft.check ?? ''}
        onChange={(value) => {
          const check = CHECK_ORDER.find((c) => c === value) ?? null;
          change({ check });
        }}
        aria-label="How a result is checked"
      >
        <Stack gap="xs">
          {CHECK_ORDER.map((kind) => (
            <Radio.Card key={kind} value={kind} p="sm" radius="md">
              <Group wrap="nowrap" align="flex-start" gap="sm">
                <Radio.Indicator mt={2} />
                <div>
                  <Text size="sm" fw={600}>
                    {CHECK_LABEL[kind]}
                    {kind === EvalCheckKind.Rule ? (
                      <Text span size="xs" c="dimmed" fw={400}>
                        {' '}
                        · recommended
                      </Text>
                    ) : null}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {CHECK_HELP[kind]}
                  </Text>
                </div>
              </Group>
            </Radio.Card>
          ))}
        </Stack>
      </Radio.Group>
      {draft.check === EvalCheckKind.Judge && markedAnswers(draft).length < JUDGE_ANSWERS ? (
        <Text size="xs" c="dimmed">
          A judge is only as good as its agreement with you. Go back and mark a real answer on at
          least two examples, one good and one bad.
        </Text>
      ) : null}
      {draft.check === EvalCheckKind.Review ? null : (
        <Textarea
          label="What should the check look at? (optional)"
          placeholder="The reply contains the order status from the data and no tracking number that isn’t in it."
          autosize
          minRows={1}
          maxRows={4}
          maxLength={400}
          value={draft.checkRule}
          onChange={(e) => {
            change({ checkRule: e.currentTarget.value });
          }}
        />
      )}
      {suggestions.available ? (
        <Group>
          <SuggestButton
            label="Suggest a Check"
            busy={suggestions.busy}
            disabled={draft.goal.trim() === ''}
            onClick={() => void suggest()}
          />
        </Group>
      ) : null}
      {proposal === null ? null : (
        <Proposal
          onUse={() => {
            change({ check: proposal.check, checkRule: proposal.rule });
            setProposal(null);
          }}
          onDismiss={() => {
            setProposal(null);
          }}
        >
          <Text size="sm" fw={600}>
            {CHECK_LABEL[proposal.check]}
          </Text>
          {proposal.rule === '' ? null : <Text size="sm">{proposal.rule}</Text>}
        </Proposal>
      )}
      <div>
        <Text size="sm" fw={500} mb={4}>
          How often must it pass?
        </Text>
        <SegmentedControl
          fullWidth
          size="sm"
          aria-label="How often it must pass"
          value={draft.bar ?? ''}
          data={BAR_ORDER.map((bar) => ({ value: bar, label: BAR_LABEL[bar] }))}
          onChange={(value) => {
            change({ bar: BAR_ORDER.find((b) => b === value) ?? null });
          }}
        />
        <Text size="xs" c="dimmed" mt={4}>
          {draft.bar === null
            ? 'This is a product decision, not a score to maximize. Pick the one that fits.'
            : BAR_HELP[draft.bar]}
        </Text>
      </div>
    </Stack>
  );
}

/** One model as the picker shows it: its name, and its score and price where they are known. */
const modelNote = (row: ModelRowDto): string => {
  const score =
    row.intelligence === null ? 'score unknown' : `score ${formatScore(row.intelligence)}`;
  const price =
    row.costPerTaskUsd === null ? 'price unknown' : `${formatCost(row.costPerTaskUsd)} a task`;
  return `${score} · ${price}`;
};

/** The models to compare, which an eval can do without: it runs on the one the code uses until some are picked. */
function ModelsToCompare({
  draft,
  change,
  models,
}: StepProps & { readonly models: readonly ModelRowDto[] }) {
  const [other, setOther] = useState('');
  const byId = new Map(models.map((m) => [m.model, m]));
  // A model typed by hand, or carried in by a plan, stays pickable and removable even though the list lacks it.
  const data: ComboboxItem[] = [
    ...models.map((m) => ({ value: m.model, label: m.name })),
    ...draft.modelIds.filter((id) => !byId.has(id)).map((id) => ({ value: id, label: id })),
  ];
  const addOther = (): void => {
    const id = cleanModelId(other);
    if (id === '') return;
    if (!draft.modelIds.includes(id)) change({ modelIds: [...draft.modelIds, id] });
    setOther('');
  };
  return (
    <Stack gap="sm">
      <MultiSelect
        label="Models to try"
        description="Pick the one you use now and a cheaper one, to see whether the cheaper one is good enough."
        placeholder={draft.modelIds.length === 0 ? 'Search models' : ''}
        searchable
        clearable
        data={data}
        value={[...draft.modelIds]}
        maxDropdownHeight={260}
        onChange={(modelIds) => {
          change({ modelIds });
        }}
        renderOption={({ option }) => {
          const row = byId.get(option.value);
          return (
            <div>
              <Text size="sm">{option.label}</Text>
              {row === undefined ? null : (
                <Text size="xs" c="dimmed">
                  {modelNote(row)}
                </Text>
              )}
            </div>
          );
        }}
      />
      <Group gap="xs" align="flex-end" wrap="nowrap">
        <TextInput
          style={{ flex: 1 }}
          label="A model that isn’t listed"
          placeholder="its id, such as acme/model-b"
          value={other}
          onChange={(e) => {
            setOther(e.currentTarget.value);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            addOther();
          }}
        />
        <Button variant="default" disabled={cleanModelId(other) === ''} onClick={addOther}>
          Add Model
        </Button>
      </Group>
      <NumberInput
        label="Most one run may cost (optional)"
        description="A run is every example, on every model above."
        placeholder="No cap"
        prefix="$"
        min={0}
        max={10_000}
        decimalScale={2}
        allowNegative={false}
        hideControls
        value={draft.costCap ?? ''}
        onChange={(value) => {
          change({ costCap: typeof value === 'number' ? value : null });
        }}
      />
      <div>
        <Text size="sm" fw={500} mb={4}>
          If several models pass
        </Text>
        <SegmentedControl
          fullWidth
          size="sm"
          aria-label="If several models pass"
          value={draft.pick}
          data={[
            { value: EvalPick.Cheapest, label: 'Pick the cheapest model that passes' },
            { value: EvalPick.Best, label: 'Pick the best score' },
          ]}
          onChange={(value) => {
            change({ pick: value === EvalPick.Best ? EvalPick.Best : EvalPick.Cheapest });
          }}
        />
      </div>
    </Stack>
  );
}

function Line({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm">{children}</Text>
    </div>
  );
}

export function ReviewStep({
  draft,
  change,
  prefill,
  models,
}: StepProps & {
  readonly prefill: NewEvalPrefill;
  readonly models: readonly ModelRowDto[];
}) {
  // A plan's own models are shown to be changed; anyone else opts in.
  const [comparing, setComparing] = useState(draft.modelIds.length > 0);
  const cases = completeCases(draft).length;
  const marked = markedAnswers(draft).length;
  return (
    <Stack gap="sm">
      <div>
        <Text fw={600}>What the agent will build</Text>
        <Why>Creating the task runs no model. Go back to change any of this.</Why>
      </div>
      <Line label="Task">{`Write the eval for ${draft.name.trim()}`}</Line>
      <Line label="What it should do well">{draft.goal.trim()}</Line>
      {(
        [
          ['Decision', prefill.decision],
          ['Why we are asking', prefill.evidence],
          ['Expected answer', prefill.oracle],
          ['Baseline and bar', prefill.coverageAndBar],
        ] as const
      ).map(([label, text]) =>
        text === undefined || text.trim() === '' ? null : (
          <Line key={label} label={label}>
            <span style={{ whiteSpace: 'pre-line' }}>{text}</span>
          </Line>
        ),
      )}
      <Line label="Examples">
        {`${String(cases)} ${cases === 1 ? 'example' : 'examples'}${
          marked === 0 ? '' : `, ${String(marked)} with a real answer you marked`
        }`}
      </Line>
      <Line label="How it tells good from bad">
        {draft.check === null ? '' : CHECK_LABEL[draft.check]}
        {draft.check === EvalCheckKind.Review || draft.checkRule.trim() === ''
          ? ''
          : `: ${draft.checkRule.trim()}`}
      </Line>
      <Line label="How often it must pass">{draft.bar === null ? '' : BAR_LABEL[draft.bar]}</Line>
      <Line label="How it runs">
        The free check runs with your project’s other checks. A paid run happens only when you start
        it.
      </Line>
      {comparing ? (
        <ModelsToCompare draft={draft} change={change} models={models} />
      ) : (
        <Line label="Model">
          The one your code uses now.{' '}
          <Anchor
            component="button"
            type="button"
            size="sm"
            onClick={() => {
              setComparing(true);
            }}
          >
            Compare others too
          </Anchor>
        </Line>
      )}
    </Stack>
  );
}
