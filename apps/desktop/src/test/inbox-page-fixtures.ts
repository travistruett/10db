import {
  inboxRowKey,
  inboxRowSort,
  readyPassOf,
  type InboxItemDto,
  type InboxRowRef,
} from '@10db/contracts';
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { daemonUrl, server } from './daemon';

/**
 * Serves Open with the one card and its row, an empty list for every other state, and an empty context for the
 * question. A test that serves `GET /inbox` for the other readers calls this beside it.
 */
export function serveOpenRows(card: InboxItemDto): void {
  const row: InboxRowRef = {
    key: inboxRowKey(card),
    sort: inboxRowSort('open', { ...card, sentAt: card.send?.sentAt ?? null }),
    passId: readyPassOf(card),
    ids: [card.id],
  };
  server.use(
    http.get(daemonUrl('/inbox/:id/context'), () => HttpResponse.json({ messages: [] })),
    http.get(daemonUrl('/inbox/page'), ({ request }) => {
      const params = new URL(request.url).searchParams;
      const open = params.get('state') !== 'waiting' && params.get('state') !== 'resolved';
      return HttpResponse.json({
        items: open ? [card] : [],
        total: open ? 1 : 0,
        page: 1,
        pageSize: Number(params.get('pageSize') ?? '25'),
        rows: open ? [row] : [],
        next: null,
      });
    }),
  );
}

/**
 * A card's title is on screen twice in the Inbox: on its row in the panel's listbox, and in the content. These
 * read the content, so a test that looks for a card's text finds one element.
 */
const IN_LIST = '[role="listbox"] *';
type TextQuery = Parameters<typeof screen.findByText>;
export const findText = (text: TextQuery[0], options?: TextQuery[1]) =>
  screen.findByText(text, { ...options, ignore: IN_LIST });
export const getText = (text: TextQuery[0], options?: TextQuery[1]) =>
  screen.getByText(text, { ...options, ignore: IN_LIST });
export const queryText = (text: TextQuery[0], options?: TextQuery[1]) =>
  screen.queryByText(text, { ...options, ignore: IN_LIST });
