import {
  hasTags,
  KnowledgeItemKind,
  KnowledgeScope,
  LOST_PAGE,
  TAG_PAGE,
  tidyTags,
  type KnowledgeItemDto,
  type KnowledgeTags,
  type ProjectViewDto,
  type TaggedRecord,
  type TagRecords,
  type TagSuggestionsDto,
} from '@10db/contracts';
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Checkbox,
  Collapse,
  Group,
  Loader,
  Stack,
  Text,
} from '@mantine/core';
import { IconPencil, IconSparkles } from '@tabler/icons-react';
import { useId, useState } from 'react';
import { useRecordTags, useTagRecords, type RecordsAsk } from '../../daemon/knowledge-queries';
import { ControlSize } from '../../shell/control-size';
import { FormModal } from '../../shell/form-modal';
import { TagBadges } from './applies-to';
import { AppliesToField } from './applies-to-field';

/** A record beside what was suggested for it and what the builder made of that. */
interface Row {
  readonly record: KnowledgeItemDto;
  readonly suggested: KnowledgeTags;
  readonly sure: boolean;
  readonly tags: KnowledgeTags;
  readonly ticked: boolean;
}

const wordsOf = (record: KnowledgeItemDto): string =>
  record.kind === KnowledgeItemKind.Principle ? record.statement : record.question;

const same = (a: KnowledgeTags, b: KnowledgeTags): boolean =>
  JSON.stringify(tidyTags(a)) === JSON.stringify(tidyTags(b));

const tagRow = ({ record, tags }: Row): TagRecords['records'][number] =>
  record.kind === KnowledgeItemKind.Decision
    ? { kind: record.kind, id: record.id, tags }
    : { kind: record.kind, id: record.id, tags };

function RecordRow({
  project,
  row,
  onChange,
}: {
  readonly project: ProjectViewDto;
  readonly row: Row;
  readonly onChange: (next: Row) => void;
}) {
  const [editing, setEditing] = useState(false);
  const { record, tags, ticked } = row;
  const words = wordsOf(record);
  return (
    <Group align="flex-start" wrap="nowrap" gap="sm">
      <Checkbox
        mt={2}
        aria-label={words}
        checked={ticked}
        onChange={(event) => {
          onChange({ ...row, ticked: event.currentTarget.checked });
        }}
      />
      <Stack gap={6} flex={1} miw={0}>
        <Text size="sm" lineClamp={editing ? 0 : 2}>
          {words}
        </Text>
        {/* Only a lost record of an area is asked about: one in a live area is already placed. */}
        {record.area === null ? null : (
          <Text size="xs" c="dimmed">
            Was in {record.area}
          </Text>
        )}
        {editing ? (
          <AppliesToField
            project={project}
            scopeFixed
            value={{
              target:
                record.scope === KnowledgeScope.You
                  ? { scope: KnowledgeScope.You }
                  : { scope: KnowledgeScope.Project, projectId: project.id },
              tags,
            }}
            onChange={(next) => {
              onChange({ ...row, tags: next.tags, ticked: true });
            }}
          />
        ) : (
          <TagBadges scope={record.scope} tags={tags} projectId={project.id} />
        )}
      </Stack>
      <ActionIcon
        variant="subtle"
        color="gray"
        aria-label={`Change what it applies to: ${words}`}
        aria-expanded={editing}
        onClick={() => {
          setEditing(!editing);
        }}
      >
        <IconPencil size={16} />
      </ActionIcon>
    </Group>
  );
}

/** Rows under one heading, whose checkbox ticks them all. `folded` starts it closed. */
function RowGroup({
  project,
  label,
  hint,
  rows,
  folded = false,
  onChange,
}: {
  readonly project: ProjectViewDto;
  readonly label: string;
  readonly hint: string;
  readonly rows: readonly Row[];
  readonly folded?: boolean;
  readonly onChange: (next: readonly Row[]) => void;
}) {
  const [open, setOpen] = useState(!folded);
  if (rows.length === 0) return null;
  const ticked = rows.filter((row) => row.ticked).length;
  return (
    <Stack gap="sm">
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Checkbox
          label={`${label} (${String(rows.length)})`}
          description={hint}
          styles={{ label: { fontWeight: 600 } }}
          checked={ticked === rows.length}
          indeterminate={ticked > 0 && ticked < rows.length}
          onChange={() => {
            onChange(rows.map((row) => ({ ...row, ticked: ticked < rows.length })));
          }}
        />
        {folded ? (
          <Button
            size="compact-sm"
            variant="subtle"
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
          >
            {open ? 'Hide' : 'Show'}
          </Button>
        ) : null}
      </Group>
      <Collapse expanded={open}>
        <Stack gap="md" pl="xl">
          {rows.map((row) => (
            <RecordRow
              key={row.record.id}
              project={project}
              row={row}
              onChange={(next) => {
                onChange([next]);
              }}
            />
          ))}
        </Stack>
      </Collapse>
    </Stack>
  );
}

const rowsOf = (answer: TagSuggestionsDto, waiting: ReadonlySet<string>): Row[] =>
  answer.suggestions.flatMap(({ record, tags, sure }) =>
    // One tagged, replaced or withdrawn since the question was asked is no longer up for it.
    record === null || !waiting.has(record.id)
      ? []
      : [{ record, suggested: tags, sure, tags, ticked: sure && answer.tickSure }],
  );

/** What the dialog is called, by what it asks about. */
const titleOf = (ask: RecordsAsk): string => ('lost' in ask ? 'Choose Places' : 'Suggested Tags');

function Answered({
  project,
  ask,
  what,
  answer,
  waiting,
  onAskAgain,
  onSaved,
  onClose,
}: {
  readonly project: ProjectViewDto;
  readonly ask: RecordsAsk;
  readonly what: string;
  readonly answer: TagSuggestionsDto;
  /** The records still up for the question. */
  readonly waiting: ReadonlySet<string>;
  readonly onAskAgain: () => void;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}) {
  const formId = useId();
  const [rows, setRows] = useState(() => rowsOf(answer, waiting));
  const lost = 'lost' in ask;
  const page = lost ? LOST_PAGE : TAG_PAGE;
  const tag = useTagRecords(project.id);
  const change = (next: readonly Row[]): void => {
    const changed = new Map(next.map((row) => [row.record.id, row]));
    setRows((held) => held.map((row) => changed.get(row.record.id) ?? row));
  };
  const ticked = rows.filter((row) => row.ticked);
  const sure = rows.filter((row) => row.sure);
  const group = { project, onChange: change };
  return (
    <FormModal
      opened
      size="xl"
      title={titleOf(ask)}
      onClose={onClose}
      error={tag.error?.message ?? null}
      actions={
        <>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={ticked.length === 0}
            loading={tag.isPending}
          >
            Save {ticked.length} of {rows.length}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          tag.mutate(
            {
              records: ticked.map(tagRow),
              suggested: {
                sure: sure.length,
                kept: sure.filter((row) => row.ticked && same(row.tags, row.suggested)).length,
              },
            },
            { onSuccess: onSaved },
          );
        }}
      >
        <Stack gap="lg">
          {/* A lost record is listed whether or not the account could answer for it. */}
          {answer.unavailable === null ? null : (
            <Alert color="yellow" py="xs">
              {answer.unavailable}
            </Alert>
          )}
          <Group justify="space-between" align="flex-start" wrap="nowrap">
            <Text size="sm" c="dimmed">
              {rows.length === 0
                ? 'Everything it read has been dealt with since.'
                : 'Save the ones you agree with. Agents then get each one only for the work it is about.'}
              {waiting.size > page
                ? ` These are the newest ${String(page)} of ${String(waiting.size)} ${what}; the rest come up next time.`
                : ''}
            </Text>
            <Button size="compact-sm" variant="subtle" flex="none" onClick={onAskAgain}>
              Ask Again
            </Button>
          </Group>
          <RowGroup
            {...group}
            label="For Some Work"
            hint="Its own words say what it is about."
            rows={rows.filter((row) => row.sure && hasTags(row.suggested))}
          />
          <RowGroup
            {...group}
            label="Check These"
            hint={
              answer.unavailable === null
                ? 'A guess. Tick the ones that are right, or change them.'
                : 'Nothing was suggested for some of these. Change where each applies, or tick it to file it for the whole project.'
            }
            rows={rows.filter((row) => !row.sure)}
          />
          <RowGroup
            {...group}
            // A lost record here is ticked and moves on Save, so it is in sight; the others only stop being asked about.
            folded={!lost}
            label="For All Work"
            hint={
              lost
                ? 'Nothing narrows them. Saving files them for the whole project.'
                : 'Nothing narrows them. Saving stops them from being suggested again.'
            }
            rows={rows.filter((row) => row.sure && !hasTags(row.suggested))}
          />
        </Stack>
      </form>
    </FormModal>
  );
}

/**
 * What was suggested for a list of records, asked of the project's own account when it opens and saved in one write.
 * The builder ticks, changes or leaves each.
 */
export function TagsDialog({
  project,
  ask,
  what,
  waiting,
  onClose,
}: {
  readonly project: ProjectViewDto;
  readonly ask: RecordsAsk;
  /** "principles" or "decisions". */
  readonly what: string;
  /** The records still up for the question. */
  readonly waiting: ReadonlySet<string>;
  readonly onClose: () => void;
}) {
  const suggested = useRecordTags(project.id, ask);
  const answer = suggested.isFetching ? undefined : suggested.data;
  const lost = 'lost' in ask;
  // Lost records are listed with the reason above them, to be placed by hand; with others there is nothing to list.
  const problem = suggested.error?.message ?? (lost ? null : (answer?.unavailable ?? null));
  const asked = Math.min(waiting.size, lost ? LOST_PAGE : TAG_PAGE);
  if (answer !== undefined && problem === null)
    return (
      <Answered
        project={project}
        ask={ask}
        what={what}
        answer={answer}
        waiting={waiting}
        onAskAgain={() => {
          void suggested.refetch();
        }}
        onSaved={() => {
          suggested.forget();
          onClose();
        }}
        onClose={onClose}
      />
    );
  return (
    <FormModal
      opened
      size="xl"
      title={titleOf(ask)}
      onClose={onClose}
      actions={
        <>
          <Button variant="default" onClick={onClose}>
            {problem === null ? 'Close' : 'Cancel'}
          </Button>
          {problem === null ? null : (
            <Button
              onClick={() => {
                void suggested.refetch();
              }}
            >
              Try Again
            </Button>
          )}
        </>
      }
    >
      {problem === null ? (
        <Group gap="sm" wrap="nowrap" align="flex-start">
          <Loader size="sm" />
          <Box>
            <Text size="sm">
              Reading {asked === 1 ? 'a record' : `${String(asked)} ${what}`} to see{' '}
              {lost ? 'where each applies' : 'what each is about'}…
            </Text>
            <Text size="xs" c="dimmed">
              About 20 seconds, on this project’s account. You can close this and come back.
            </Text>
          </Box>
        </Group>
      ) : (
        <Alert color="yellow" title="No suggestions">
          {problem}
        </Alert>
      )}
    </FormModal>
  );
}

/**
 * Tags for the records nobody has said the place of. One the builder leaves alone is suggested again next time.
 */
export function SuggestTagsButton({
  project,
  kind,
  what,
  records,
}: {
  readonly project: ProjectViewDto;
  readonly kind: KnowledgeItemKind;
  /** "principles" or "decisions". */
  readonly what: string;
  readonly records: readonly TaggedRecord[];
}) {
  const [open, setOpen] = useState(false);
  const untagged = new Set(records.filter((r) => r.untagged).map((r) => r.id));
  if (untagged.size === 0 && !open) return null;
  return (
    <>
      <Button
        size={ControlSize.Toolbar}
        variant="default"
        leftSection={<IconSparkles size={16} />}
        onClick={() => {
          setOpen(true);
        }}
      >
        Suggest Tags
      </Button>
      {open ? (
        <TagsDialog
          project={project}
          ask={{ untagged: kind }}
          what={what}
          waiting={untagged}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
