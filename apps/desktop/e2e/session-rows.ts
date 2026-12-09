import type { Page } from '@playwright/test';

/** A session's row in the panel, by its title. */
export const sessionRow = (page: Page, title: RegExp) => page.getByRole('option', { name: title });
