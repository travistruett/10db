import { describe, expect, it } from 'vitest';
import { isTransientStatus, JudgeTransientError, reach, retryAfterMs } from './transient';

const coded = (message: string, code: string): Error => Object.assign(new Error(message), { code });

describe('what the judge tries again', () => {
  it('is HTTP 408, 429, 500, 502, 503 and 504, and no other status', () => {
    const statuses = [400, 401, 404, 408, 429, 500, 501, 502, 503, 504, 505, 529];
    expect(statuses.filter(isTransientStatus)).toEqual([408, 429, 500, 502, 503, 504]);
  });

  it.each<[string, Error, boolean]>([
    ['a failed fetch', new TypeError('fetch failed'), true],
    ['a body cut off', new TypeError('terminated'), true],
    [
      'a reset socket',
      new TypeError('fetch failed', { cause: coded('reset', 'ECONNRESET') }),
      true,
    ],
    [
      'a closed connection mid-body',
      new TypeError('terminated', { cause: coded('other side closed', 'UND_ERR_SOCKET') }),
      true,
    ],
    ['a header it cannot send', new TypeError('Headers.append: "a" is an invalid value'), false],
    [
      'a URL it cannot read',
      new TypeError('Failed to parse URL from x', {
        cause: coded('Invalid URL', 'ERR_INVALID_URL'),
      }),
      false,
    ],
    [
      'a certificate it refuses',
      new TypeError('fetch failed', { cause: coded('expired', 'CERT_HAS_EXPIRED') }),
      false,
    ],
  ])('tells %s from a dropped connection or as one', async (_name, thrown, dropped) => {
    const failed = await reach('OpenRouter', new AbortController().signal, () =>
      Promise.reject(thrown),
    ).catch((error: unknown) => error);
    if (dropped) expect(failed).toBeInstanceOf(JudgeTransientError);
    else expect(failed).toBe(thrown);
  });

  it('reads Retry-After, in seconds or as a date, from the time it is given', () => {
    const now = Date.parse('2026-10-13T12:00:00.000Z');
    expect([
      retryAfterMs('30', now),
      retryAfterMs('Tue, 13 Oct 2026 12:00:45 GMT', now),
      retryAfterMs('Tue, 13 Oct 2026 11:00:00 GMT', now),
      retryAfterMs('soon', now),
      retryAfterMs(null, now),
    ]).toEqual([30_000, 45_000, 0, null, null]);
  });
});
