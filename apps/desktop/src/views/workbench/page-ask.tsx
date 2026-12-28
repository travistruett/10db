import type { InboxItemDto } from '@10db/contracts';
import { QuestionCard } from '../../conversation/permission-request';

/**
 * The page's open question or permission, answered on the page as the Inbox answers it (Workbench
 * spec §4.3, W5): the Inbox's own card, its options, note and recording. Answered here, it goes at
 * once; answered in the Inbox, once the Inbox is read again. Drawn keyed by the item's id, so a draft
 * or a pending answer never passes to another card.
 */
export function PageAsk({ item }: { readonly item: InboxItemDto }) {
  // The Workbench's keys move between pages; the card is answered with the pointer or ⌘↩ in its note.
  return <QuestionCard item={item} shortcuts={false} px="md" py="xs" />;
}
