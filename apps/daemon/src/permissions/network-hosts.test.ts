import { InvalidError } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { checkNetworkHost } from './network-hosts';

// The host rules of a project's network allowlist. `test/network-hosts-api.test.ts` runs one accepted
// and one refused host through the API; the tables live here.
describe('checkNetworkHost: which hosts are accepted', () => {
  it.each([
    { name: 'a host', input: 'index.crates.io', stored: 'index.crates.io' },
    { name: 'a second host', input: 'static.crates.io', stored: 'static.crates.io' },
    { name: 'a wildcard', input: '*.crates.io', stored: '*.crates.io' },
    { name: 'upper case, folded', input: 'Index.Crates.IO', stored: 'index.crates.io' },
    {
      name: 'padded with spaces, trimmed',
      input: '  registry.npmjs.org ',
      stored: 'registry.npmjs.org',
    },
    { name: 'a public address', input: '192.0.2.7', stored: '192.0.2.7' },
  ])('accepts $name and folds it to what a card answer stores', ({ input, stored }) => {
    expect(checkNetworkHost(input)).toBe(stored);
  });

  it.each([
    { name: 'the wildcard alone', input: '*', message: /too broad/ },
    { name: 'a bare top-level domain', input: 'com', message: /too broad/ },
    { name: 'a wildcard over a top-level domain', input: '*.com', message: /too broad/ },
    { name: 'a wildcard with nothing after it', input: '*.', message: /too broad/ },
    { name: 'localhost', input: 'localhost', message: /Allow localhost/ },
    { name: 'a name under localhost', input: 'app.localhost', message: /Allow localhost/ },
    { name: 'a wildcard under localhost', input: '*.localhost', message: /Allow localhost/ },
    { name: 'the IPv4 loopback address', input: '127.0.0.1', message: /Allow localhost/ },
    { name: 'another IPv4 loopback address', input: '127.5.5.5', message: /Allow localhost/ },
    { name: 'the IPv6 loopback address', input: '::1', message: /Allow localhost/ },
    { name: 'the bracketed IPv6 loopback address', input: '[::1]', message: /Allow localhost/ },
    { name: 'the unspecified address', input: '0.0.0.0', message: /Allow localhost/ },
    { name: 'a shortened loopback address', input: '127.1', message: /can't be listed/ },
    { name: 'a hex loopback address', input: '0x7f.0.0.1', message: /can't be listed/ },
    { name: 'an octal loopback address', input: '0177.0.0.1', message: /can't be listed/ },
    { name: 'a whole-number loopback address', input: '2130706433', message: /can't be listed/ },
    { name: 'a shortened unspecified address', input: '0.0', message: /can't be listed/ },
    { name: 'a wildcard over addresses', input: '*.0.0', message: /can't be listed/ },
    { name: 'another 0.x address', input: '0.1.2.3', message: /Allow localhost/ },
    { name: 'the metadata address', input: '169.254.169.254', message: /link-local/ },
    { name: 'a wildcard over a shared suffix', input: '*.co.uk', message: /too broad/ },
    { name: 'a wildcard over a hosting suffix', input: '*.github.io', message: /too broad/ },
    {
      name: 'a label over 63 characters',
      input: `${'a'.repeat(64)}.com`,
      message: /can't be listed/,
    },
    {
      name: 'a name over 253 characters',
      input: `${'a.'.repeat(130)}com`,
      message: /can't be listed/,
    },
    { name: 'a name with an underscore', input: 'my_service', message: /can't be listed/ },
    { name: 'an IPv6 address', input: 'fe80::1', message: /can't be listed/ },
    { name: 'a URL', input: 'https://index.crates.io', message: /can't be listed/ },
    { name: 'a host with a port', input: 'index.crates.io:443', message: /can't be listed/ },
    { name: 'a host with a path', input: 'crates.io/api', message: /can't be listed/ },
    { name: 'a host with a space', input: 'index crates.io', message: /can't be listed/ },
    { name: 'a wildcard in the middle', input: 'index.*.io', message: /can't be listed/ },
    { name: 'an empty label', input: 'index..crates.io', message: /can't be listed/ },
    { name: 'a leading dot', input: '.crates.io', message: /can't be listed/ },
    { name: 'a trailing dot', input: 'crates.io.', message: /can't be listed/ },
    { name: 'a blank host', input: '   ', message: /Enter a host/ },
  ])('refuses $name with a message', ({ input, message }) => {
    expect(() => checkNetworkHost(input)).toThrow(InvalidError);
    expect(() => checkNetworkHost(input)).toThrow(message);
  });
});
