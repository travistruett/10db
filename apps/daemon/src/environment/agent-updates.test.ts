import { describe, expect, it } from 'vitest';
import { AGENT_PINS } from './agent-pins';
import { decideUpdate, effectiveRelease, UpdateDecision } from './agent-updates';

describe('what a polled release means for the copy 10db runs', () => {
  it.each([
    // running, pin, latest, set aside → decision
    ['1.2.3', '1.2.3', '1.2.4', null, UpdateDecision.Adopt],
    ['1.2.3', '1.2.3', '1.3.0', null, UpdateDecision.Adopt],
    ['1.2.4', '1.2.3', '1.2.4', null, UpdateDecision.None],
    ['1.2.4', '1.2.3', '1.2.3', null, UpdateDecision.None],
    ['1.2.3', '1.2.3', '1.2.4', '1.2.4', UpdateDecision.None],
    ['1.2.3', '1.2.3', '1.2.5', '1.2.4', UpdateDecision.Adopt],
    ['1.2.3', '1.2.3', '2.0.0', null, UpdateDecision.NewerMajor],
    ['1.2.3', '1.2.3', '2.0.0-beta.1', null, UpdateDecision.None],
    ['1.2.3', '1.2.3', null, null, UpdateDecision.None],
    // Codex's 0.x minors count as the same major.
    ['0.174.0', '0.174.0', '0.175.0', null, UpdateDecision.Adopt],
  ] as const)('%s on pin %s, latest %s, %s set aside: %s', (running, pin, latest, aside, kind) => {
    expect(decideUpdate({ running, pin, latest, setAside: aside, held: null }).kind).toBe(kind);
  });

  it.each([
    // latest, held by CI → decision
    ['1.2.4', '1.2.4', UpdateDecision.None],
    ['1.2.5', '1.2.4', UpdateDecision.Adopt],
    ['1.2.4', null, UpdateDecision.Adopt],
  ] as const)('latest %s while CI holds %s: %s', (latest, held, kind) => {
    expect(
      decideUpdate({ running: '1.2.3', pin: '1.2.3', latest, setAside: null, held }).kind,
    ).toBe(kind);
  });

  it('runs an adopted release only while it is the same major as the pin and newer than it', () => {
    const pin = AGENT_PINS.claude;
    const [major, minor] = pin.version.split('.').map(Number);
    const sha = 'sha512-x';
    const same = `${String(major)}.${String((minor ?? 0) + 1)}.0`;
    expect(effectiveRelease(pin, { version: same, sha512: sha }).version).toBe(same);
    expect(effectiveRelease(pin, { version: same, sha512: sha }).sha512).toBe(sha);
    expect(effectiveRelease(pin, { version: `${String((major ?? 0) + 1)}.0.0`, sha512: sha })).toBe(
      pin,
    );
    expect(effectiveRelease(pin, { version: pin.version, sha512: sha })).toBe(pin);
    expect(effectiveRelease(pin, null)).toBe(pin);
  });
});
