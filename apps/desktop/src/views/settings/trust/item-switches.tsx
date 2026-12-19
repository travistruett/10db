import type { TrustOverrides } from '@10db/contracts';
import { SegmentedControl } from '@mantine/core';
import { SettingRow, SettingsCard, SettingsCardHeading } from '../setting-row';
import { boolOf, choiceOf, choices, isChoice, itemValue, type ItemRecord } from './overrides';

/** One card of Default/On/Off switches, one row per item of the builder's, all on unless turned off. */
export function ItemSwitches({
  title,
  description,
  field,
  items,
  overrides,
  disabled,
  onSet,
}: {
  readonly title: string;
  readonly description?: string;
  readonly field: ItemRecord;
  readonly items: readonly {
    readonly key: string;
    readonly label: string;
    readonly line?: string;
    readonly on?: boolean;
  }[];
  readonly overrides: TrustOverrides | undefined;
  readonly disabled?: boolean;
  readonly onSet: (field: ItemRecord, key: string, value: boolean | undefined) => void;
}) {
  // With nothing to switch, the heading and its line say why, with no empty card under them.
  if (items.length === 0)
    return (
      <SettingsCardHeading title={title} {...(description === undefined ? {} : { description })} />
    );
  return (
    <SettingsCard title={title} {...(description === undefined ? {} : { description })}>
      {items.map((item) => (
        <SettingRow
          key={item.key}
          label={item.label}
          {...(item.line === undefined ? {} : { description: item.line })}
        >
          <SegmentedControl
            aria-label={item.label}
            size="xs"
            fullWidth
            disabled={overrides === undefined || disabled === true}
            value={choiceOf(itemValue(overrides, field, item.key))}
            data={choices(item.on)}
            onChange={(value) => {
              if (isChoice(value)) onSet(field, item.key, boolOf(value));
            }}
          />
        </SettingRow>
      ))}
    </SettingsCard>
  );
}
