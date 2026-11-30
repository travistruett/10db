import { mintId, type ScreenRenderRequest } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  VISIBLE_WINDOW_GRACE_MS,
  createScreenBroker,
  type ScreenAsk,
  type ScreenSpec,
} from './broker';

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
  how?: ScreenAsk,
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

describe('a request whose long-poll died', () => {
  it('goes back to the window that asks again without answering it', async () => {
    const broker = createScreenBroker();
    const first = ask(broker, { visible: true, window: 'laptop' });
    const outcome = broker.request(spec);
    await vi.advanceTimersByTimeAsync(0);
    const lost = first.got();
    if (!lost) throw new Error('the window was handed nothing');
    // The answer never reached the window: it asks again, having drawn nothing.
    const again = ask(broker, { visible: true, window: 'laptop' });
    await vi.advanceTimersByTimeAsync(0);
    expect(again.got()?.id).toBe(lost.id);
    broker.refuse(lost.id, 'answered on the second ask');
    await expect(outcome).resolves.toEqual({ ok: false, reason: 'answered on the second ask' });
  });

  it('stays with its window while another window asks', async () => {
    const broker = createScreenBroker();
    const laptop = ask(broker, { visible: true, window: 'laptop' });
    void broker.request(spec);
    await vi.advanceTimersByTimeAsync(0);
    expect(laptop.got()?.screen).toBe('board');
    const studio = ask(broker, { visible: true, window: 'studio' });
    await vi.advanceTimersByTimeAsync(0);
    expect(studio.got()).toBeUndefined();
  });
});
