import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEVELOPER_TOOLS_SETTINGS_URL, MICROPHONE_SETTINGS_URL } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const Capability = z.object({
  permissions: z.array(
    z.union([
      z.string(),
      z.object({
        identifier: z.string(),
        allow: z.array(z.object({ url: z.string() })).optional(),
      }),
    ]),
  ),
});

/** The addresses the main window's opener may open. */
function openerScope(): string[] {
  const file = join(import.meta.dirname, '../../src-tauri/capabilities/default.json');
  const capability = Capability.parse(JSON.parse(readFileSync(file, 'utf8')));
  return capability.permissions.flatMap((permission) =>
    typeof permission === 'string' || permission.identifier !== 'opener:allow-open-url'
      ? []
      : (permission.allow ?? []).map((entry) => entry.url),
  );
}

describe('the desktop opener scope', () => {
  it('opens https pages and two System Settings panes, and nothing else', () => {
    const others = openerScope().filter((url) => !url.startsWith('https://'));
    // The glob reads `[?]` as a literal question mark.
    expect(others).toEqual(
      [DEVELOPER_TOOLS_SETTINGS_URL, MICROPHONE_SETTINGS_URL].map((url) => url.replace('?', '[?]')),
    );
  });
});
