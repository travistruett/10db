import { TagsInput } from '@mantine/core';
import type { useProjectFields } from './project-fields-state';
import { SettingRow, SettingsCard } from './setting-row';

type Fields = ReturnType<typeof useProjectFields>;

/**
 * What a review link needs beyond the app itself, which it starts as any copy does (App Commands): the hosts
 * the reviewer's browser may call. Saved by the page's bar with the rest.
 */
export function SharedCopiesCard({ fields }: { readonly fields: Fields }) {
  const { values, errors, set } = fields;
  return (
    <SettingsCard
      title="Shared Copies"
      description="Share for Review gives someone a copy of your app, started with the commands above."
    >
      <SettingRow
        label="Browser Hosts"
        description="Other sites the app calls from the reviewer's browser, such as fonts or an API. Any other is blocked."
        stacked
      >
        <TagsInput
          aria-label="Browser Hosts"
          placeholder="Add a host"
          value={[...values.guestBrowserHosts]}
          error={errors.guestBrowserHosts}
          onChange={(guestBrowserHosts) => {
            set({ guestBrowserHosts });
          }}
        />
      </SettingRow>
    </SettingsCard>
  );
}
