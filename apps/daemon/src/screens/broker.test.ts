import { mintId, type ScreenRenderRequest } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VISIBLE_WINDOW_GRACE_MS, createScreenBroker, type ScreenSpec } from './broker';

// Which window a screen goes to when more than one is asking: a visible (or silent) one first; a hidden
// one, which can only refuse, once the grace has passed with no visible ask and no visible window drawing.

const spec: ScreenSpec = {
  shapeId: mintId('Shape'),
  projectId: mintId('Project'),
  screen: 'board',
  width: 1200,
  height: 900,
};
const VISIBLE = { visible: true } as const;
const HIDDEN = { visible: false } as const;

/** A window's ask, and what it was handed (undefined while it still waits). */
function ask(
  broker: ReturnType<typeof createScreenBroker>,
  how?: { readonly visible: boolean },
): { readonly got: () => ScreenRenderRequest | null | undefined } {
  let got: ScreenRenderRequest | null | undefined;
  void broker.claim(undefined, how).then((r) => {
    got = r;
  });
  return { got: () => got };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a screen’s hand-off between windows', () => {
  it('goes to a visible or silent waiter first, oldest first, never a hidden one', async () => {
    const broker = createScreenBroker();
    const hidden = ask(broker, HIDDEN);
    const silent = ask(broker);
    const visible = ask(broker, VISIBLE);
    void broker.request(spec);
    void broker.request(spec);
    await vi.advanceTimersByTimeAsync(0);
    expect(silent.got()?.screen).toBe('board');
    expect(visible.got()?.screen).toBe('board');
    expect(hidden.got()).toBeUndefined();
  });

  it('is held for a visible ask within the grace, which takes it from the hidden waiter', async () => {
    const broker = createScreenBroker();
    const hidden = ask(broker, HIDDEN);
    void broker.request(spec);
    await vi.advanceTimersByTimeAsync(VISIBLE_WINDOW_GRACE_MS - 1);
    expect(hidden.got()).toBeUndefined();
    const visible = ask(broker, VISIBLE);
    await vi.advanceTimersByTimeAsync(0);
    expect(visible.got()?.screen).toBe('board');
    await vi.advanceTimersByTimeAsync(VISIBLE_WINDOW_GRACE_MS);
    expect(hidden.got()).toBeUndefined();
  });

  it('waits for a drawing visible window’s next ask, past the grace, while its request is open', async () => {
    const broker = createScreenBroker();
    const drawer = ask(broker, VISIBLE);
    void broker.request(spec);
    await vi.advanceTimersByTimeAsync(0);
    const drawing = drawer.got();
    if (!drawing) throw new Error('the visible window was handed nothing');
    const hidden = ask(broker, HIDDEN);
    void broker.request(spec);
    await vi.advanceTimersByTimeAsync(VISIBLE_WINDOW_GRACE_MS * 3);
    expect(hidden.got()).toBeUndefined();
    broker.refuse(drawing.id, 'drawn elsewhere');
    const next = ask(broker, VISIBLE);
    await vi.advanceTimersByTimeAsync(0);
    expect(next.got()?.screen).toBe('board');
    expect(hidden.got()).toBeUndefined();
  });

  it('goes to a hidden waiter at the grace’s end when no visible window asked or is drawing', async () => {
    const broker = createScreenBroker();
    const hidden = ask(broker, HIDDEN);
    void broker.request(spec);
    await vi.advanceTimersByTimeAsync(VISIBLE_WINDOW_GRACE_MS - 1);
    expect(hidden.got()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(hidden.got()?.screen).toBe('board');
  });
});
