import { mintId, type ScreenRenderRequest } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScreenBroker, type ScreenAsk, type ScreenSpec } from './broker';

const spec: ScreenSpec = {
  shapeId: mintId('Shape'),
  projectId: mintId('Project'),
  screen: 'board',
  width: 1200,
  height: 900,
};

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
