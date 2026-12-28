import { notifications } from '@mantine/notifications';

/**
 * Says a press that should have opened a page did not. `url` is a public address the builder can open by hand;
 * leave it out for a sign-in page, whose address carries the request.
 */
export function showPageNotOpened(url?: string): void {
  notifications.show({
    color: 'red',
    title: "Couldn't open the page",
    message:
      url === undefined
        ? 'Check that this Mac has a default browser, then try again.'
        : `Open ${url} yourself.`,
  });
}
