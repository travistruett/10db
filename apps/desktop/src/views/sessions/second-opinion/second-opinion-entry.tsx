import type { ConversationItemDto, SecondOpinionId } from '@10db/contracts';
import { createElement } from 'react';
import type { ConversationEntry } from '../../../conversation';
import { useAccounts } from '../../../daemon/account-queries';
import { SecondOpinionCard } from './second-opinion-card';

type Opinion = Extract<ConversationItemDto, { kind: 'second_opinion' }>['opinion'];

export interface SecondOpinionContext {
  readonly rowTitle: (key: string) => string | null;
  readonly onOpen: (id: SecondOpinionId) => void;
}

function CardWithAccount({
  opinion,
  context,
}: {
  readonly opinion: Opinion;
  readonly context: SecondOpinionContext;
}) {
  const accounts = useAccounts();
  const label = accounts.data?.find((a) => a.id === opinion.accountId)?.label ?? 'another account';
  return (
    <SecondOpinionCard
      opinion={opinion}
      accountLabel={label}
      rowTitle={context.rowTitle}
      onOpen={() => {
        context.onOpen(opinion.id);
      }}
    />
  );
}

/** A `second_opinion` item as its card; any other item is not this map's, so it answers undefined. */
export function secondOpinionEntry(
  item: ConversationItemDto,
  context: SecondOpinionContext,
): ConversationEntry | undefined {
  if (item.kind !== 'second_opinion') return undefined;
  const { opinion } = item;
  return {
    kind: 'custom',
    id: item.id,
    render: () => createElement(CardWithAccount, { opinion, context }),
  };
}
