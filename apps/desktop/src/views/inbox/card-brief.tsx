import { briefOf, type InboxItemDto, type InboxOption } from '@10db/contracts';
import { List, Stack, Text } from '@mantine/core';
import { optionLabel } from './permission-labels';

/** What an answer says about being taken back, in words; none for an answer that only records something. */
const UNDO_WORDS = { yes: 'Can be undone.', no: "Can't be undone." } as const;

/** What a button needs before it is pressed, so the builder knows before the click. */
export function needsNote(option: InboxOption): boolean {
  return option.needsNote === true;
}

/** What one answer line says besides its description: whether it can be undone and whether it needs a note. */
function marks(option: InboxOption): string {
  return [
    option.undo === undefined ? null : UNDO_WORDS[option.undo],
    needsNote(option) ? 'Needs your note.' : null,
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
 * A builder card's opening, in 10db's own words: what happened, why it is yours, what each button does and what
 * happens if it is left. It is one column of plain lines, so a phone's sheet and the window's pane read alike.
 * Null for a card raised with no brief, which draws as before.
 */
export function CardBriefBlock({
  item,
  area = null,
}: {
  readonly item: InboxItemDto;
  /** The name of the area a principle proposal is for, which its area answer names. */
  readonly area?: string | null;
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
      {item.options.length === 0 ? null : (
        <div data-testid="brief-buttons">
          <Text size="sm" fw={600}>
            What each button does:
          </Text>
          <List size="sm" spacing={2} withPadding>
            {item.options.map((option) => (
              <List.Item key={option.label}>
                <Text span fw={500}>
                  {optionLabel(item, option, area)}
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
