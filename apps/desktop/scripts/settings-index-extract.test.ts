import { describe, expect, it } from 'vitest';
import { extractSettingsEntries } from './settings-index-extract';

const SOURCE = `
const CARD = 'Harnesses';
const CHOICES = [{ label: 'On' }, { label: 'Off' }];
const LOCAL = [{ label: 'Mine', description: 'A local table row.' }];
const BASE = [{ label: 'Derived' }];
const DERIVED = KEYS.map((key) => ({ key, ...BASE[key] }));
export function Page({ rows }) {
  return (
    <SettingsCard title={CARD} description="Where agents run.">
      <SettingRow label="Base Branch" description="Where tasks land." searchTerms={['main trunk']}>
        <input />
      </SettingRow>
      <SettingRow label={'Gate Command'}><input /></SettingRow>
      <SettingRow label={SWITCH}><input /></SettingRow>
      {TABLE.map((row) => (
        <SettingRow key={row.key} label={row.label}><input /></SettingRow>
      ))}
      {LOCAL.map((row) => (
        <SettingRow key={row.label} label={row.label}><input /></SettingRow>
      ))}
      {DERIVED.map((row) => (
        <SettingRow key={row.label} label={row.label}><input /></SettingRow>
      ))}
      <SettingRow label="Empty" searchTerms={[]}><p /></SettingRow>
      {rows.map((r) => (
        <SettingRow key={r} label={r.label} searchTerms={['Web, Mail', 'Your Skills']}><input /></SettingRow>
      ))}
      <SettingRow label={rows[0].label}><input /></SettingRow>
      <ItemSwitches title="Your Skills"><p /></ItemSwitches>
      <IntegrationCard name="Slack" focusName="slack"><p /></IntegrationCard>
    </SettingsCard>
  );
}`;

describe('extractSettingsEntries', () => {
  it('reads literal, constant and table labels, lists searchTerms for a computed label, counts the rest', () => {
    const { entries, computed } = extractSettingsEntries(SOURCE, 'page.tsx', {
      constants: new Map([['SWITCH', 'Update by itself']]),
      tables: new Map([['TABLE', [{ label: 'Web', description: 'Searches the web.' }]]]),
    });
    expect(entries).toEqual([
      { kind: 'card', label: 'Harnesses', description: 'Where agents run.' },
      { kind: 'row', label: 'Base Branch', description: 'Where tasks land.', terms: 'main trunk' },
      { kind: 'row', label: 'Gate Command' },
      { kind: 'row', label: 'Update by itself' },
      { kind: 'row', label: 'Web', description: 'Searches the web.' },
      { kind: 'row', label: 'Mine', description: 'A local table row.' },
      { kind: 'row', label: 'Derived' },
      { kind: 'row', label: 'Web, Mail' },
      { kind: 'row', label: 'Your Skills' },
      { kind: 'card', label: 'Your Skills' },
      { kind: 'integration', label: 'Slack', focus: 'slack' },
    ]);
    expect(computed).toBe(1);
  });
});
