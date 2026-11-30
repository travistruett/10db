import { describe, expect, it } from 'vitest';
import { HostCommandError } from './host-store';
import { shownAtLoad } from './shown-mac';

describe('shownAtLoad', () => {
  it('says the host list is unreadable when host_state fails, never This Mac', async () => {
    const message = '/data/window-hosts.json: expected value at line 1 column 1';
    const shown = await shownAtLoad(() => Promise.reject(new HostCommandError(message)));
    expect(shown).toEqual({ kind: 'unreadable', message });
  });
});
