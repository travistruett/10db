import { describe, expect, it } from 'vitest';
import { cutToApp, type StorageState } from './storage-state';

// Value: protects=only the app host's cookies and its own origin's storage reach a QA lane;
// fails_when=a cookie of another host (a provider's) or another origin's storage is handed over, or
// the app's own host is dropped; why_new=the credential handed to a lane (core: secrets);
// no_claim=the state is fresh, or that a cookie on localhost is not sent to other ports.

const cookie = (domain: string) => ({
  name: 'c',
  value: 'v',
  domain,
  path: '/',
  expires: -1,
  httpOnly: true,
  secure: false,
  sameSite: 'Lax' as const,
});
const origin = (name: string) => ({ origin: name, localStorage: [{ name: 'k', value: 'v' }] });

describe('cutToApp', () => {
  it.each<[string, string, string, string[]]>([
    ['a localhost cookie', 'http://localhost:8800', 'localhost', ['localhost']],
    ['a .localhost cookie', 'http://localhost:8800', '.localhost', ['.localhost']],
    ['[::1] matches ::1', 'http://[::1]:8800', '::1', ['::1']],
    ['a provider cookie', 'http://localhost:8800', 'api.workos.com', []],
  ])('%s', (_name, appUrl, domain, kept) => {
    const state: StorageState = { cookies: [cookie(domain)], origins: [] };
    expect(cutToApp(state, appUrl).cookies.map((c) => c.domain)).toEqual(kept);
  });

  it("drops another origin's storage", () => {
    const state: StorageState = {
      cookies: [],
      origins: [origin('http://localhost:8800'), origin('http://localhost:9000')],
    };
    expect(cutToApp(state, 'http://localhost:8800').origins.map((o) => o.origin)).toEqual([
      'http://localhost:8800',
    ]);
  });
});
