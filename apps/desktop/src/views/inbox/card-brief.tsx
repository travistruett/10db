import { briefOf, type InboxItemDto, type InboxOption } from '@10db/contracts';
import { List, Stack, Text } from '@mantine/core';
import { optionLabel } from './permission-labels';

/** What an answer says about being taken back, in words; none for an answer that only records something. */
const UNDO_WORDS = { yes: 'Can be undone.', no: "Can't be undone." } as const;

/**
 * What an answer says besides its description, so the builder knows before the click: whether it can be taken
 * back and whether it needs a note.
 */
export function marks(option: InboxOption): string {
  return [
    option.undo === undefined ? null : UNDO_WORDS[option.undo],
    option.needsNote === true ? 'Needs your note.' : null,
  ]
    .filter((part) => part !== null)
    .join(' ');
}

function Line({ label, testId, children }: { label: string; testId: string; children: string }) {
  return (
    <Text size="sm" data-testid={testId}>
      <Text span fw={600}>{`${label}: `}</Text>
      {children}
    </Text>
  );
}

/**
 * A builder card's opening, in 10db's own words: what happened, why it is yours and what happens if it is left.
 * It is one column of plain lines, so a phone's sheet and the window's pane read alike. Null for a card raised
 * with no brief.
 */
export function CardBriefBlock({
  item,
  listButtons = false,
}: {
  readonly item: InboxItemDto;
  /** Lists what each answer does, for a card whose answers are bar buttons with nowhere to say it. */
  readonly listButtons?: boolean;
}) {
  const brief = briefOf(item);
  if (brief === null) return null;
  return (
    <Stack gap={6} data-testid="card-brief">
      <Text size="sm" fw={500} data-testid="brief-happened">
        {brief.happened}
      </Text>
      {brief.did.length === 0 ? null : (
        <List size="xs" c="dimmed" spacing={2} data-testid="brief-did">
          {brief.did.map((line) => (
            <List.Item key={line}>{line}</List.Item>
          ))}
        </List>
      )}
      <Line label="Why it is yours" testId="brief-yours">
        {brief.yours}
      </Line>
      {!listButtons || item.options.length === 0 ? null : (
        <div data-testid="brief-buttons">
          <Text size="sm" fw={600}>
            What each button does:
          </Text>
          <List size="sm" spacing={2} withPadding>
            {item.options.map((option) => (
              <List.Item key={option.label}>
                <Text span fw={500}>
                  {optionLabel(item, option, null)}
                </Text>
                {` — ${option.description}`}
                {marks(option) === '' ? null : (
                  <Text span size="xs" c="dimmed">{` ${marks(option)}`}</Text>
                )}
              </List.Item>
            ))}
          </List>
        </div>
      )}
      <Line label="If you leave it" testId="brief-if-left">
        {brief.ifLeft}
      </Line>
    </Stack>
  );
}
