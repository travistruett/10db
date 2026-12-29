import { CardCallBody, type InboxItemDto } from '@10db/contracts';
import { Box, Text } from '@mantine/core';
import { Markdown } from '../../conversation';
import { ShowAllFold } from '../../shell/show-all-fold';
import { cardCallOf } from './card-reason';

/** About five lines of what a call sends, before the rest folds behind Show All. */
const CALL_FOLD_PX = 120;

/**
 * What such a call sends beyond its title, folded so the answers stay in view. It is agent output: plain text, or
 * the hardened markdown with every address written out. A call that sends nothing more draws nothing.
 */
export function CardCall({ item }: { readonly item: InboxItemDto }) {
  const drawn = cardCallOf(item);
  if (drawn === null || item.body === '') return null;
  return (
    // Opened, a long body scrolls in its own box, so the answers stay on screen.
    <Box style={{ maxHeight: '30dvh', overflowY: 'auto', flexShrink: 0 }}>
      <ShowAllFold maxHeight={CALL_FOLD_PX}>
        <Box style={{ overflowWrap: 'anywhere' }}>
          {drawn === CardCallBody.Markdown ? (
            <Markdown text={item.body} spellOutAddresses />
          ) : (
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
              {item.body}
            </Text>
          )}
        </Box>
      </ShowAllFold>
    </Box>
  );
}
