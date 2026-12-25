import { InboxKind, type InboxItemDto } from '@10db/contracts';
import { hookReview } from './hook-approval';
import { mcpReview } from './mcp-approval';

/** The two or three questions the builder most likely has about a card before they answer it, likeliest first. */
export function cardQuestions(item: InboxItemDto): readonly string[] {
  if (hookReview(item) !== null)
    return ['What does it do?', 'Is it safe to allow?', 'What do I lose if I don’t?'];
  if (mcpReview(item) !== null) return ['What is this for?', 'Is it safe to allow?'];
  switch (item.kind) {
    case InboxKind.Permission:
      return ['What does this do?', 'Is it safe to allow?'];
    case InboxKind.Plan:
      return ['What will I see change?', 'What could go wrong?', 'Would you approve it?'];
    case InboxKind.Check:
    case InboxKind.Acceptance:
    case InboxKind.Watchpoint:
      return ['What should I look at first?', 'Would you approve it?'];
    case InboxKind.Feedback:
      return ['What are they asking for?', 'What would you do?'];
    case InboxKind.PlaybookMoveReport:
      return ['What does this mean?', 'Do I need to do anything?'];
    case InboxKind.Question:
    case InboxKind.Proposal:
    case InboxKind.Review:
    case InboxKind.Flag:
      return item.options.length === 0
        ? ['What does this mean?', 'Do I need to do anything?']
        : ['What does this mean?', 'Which would you pick, and why?', 'What happens if I wait?'];
  }
}
