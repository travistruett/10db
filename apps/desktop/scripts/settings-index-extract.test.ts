import { describe, expect, it } from 'vitest';
import { extractSettingsEntries } from './settings-index-extract';

const SOURCE = `
const CARD = 'Harnesses';
export function Page({ rows }) {
  return (
    <SettingsCard title={CARD} description="Where agents run.">
      <SettingRow label="Base Branch" description="Where tasks land." searchTerms="main trunk">
        <input />
      </SettingRow>
      <SettingRow label={'Gate Command'}><input /></SettingRow>
      {rows.map((r) => (
        <SettingRow key={r} label={r.label} searchTerms="Web, Your Skills"><input /></SettingRow>
      ))}
      <SettingRow label={rows[0].label}><input /></SettingRow>
      <IntegrationCard name="Slack" focusName="slack"><p /></IntegrationCard>
    </SettingsCard>
  );
}`;

describe('extractSettingsEntries', () => {
  it('reads literal and named-constant labels, splits terms for a computed label, counts the rest', () => {
    const { entries, computed } = extractSettingsEntries(SOURCE, 'page.tsx');
    expect(entries).toEqual([
      { kind: 'card', label: 'Harnesses', description: 'Where agents run.' },
      { kind: 'row', label: 'Base Branch', description: 'Where tasks land.', terms: 'main trunk' },
      { kind: 'row', label: 'Gate Command' },
      { kind: 'row', label: 'Web' },
      { kind: 'row', label: 'Your Skills' },
      { kind: 'integration', label: 'Slack', focus: 'slack' },
    ]);
    expect(computed).toBe(1);
  });
});
