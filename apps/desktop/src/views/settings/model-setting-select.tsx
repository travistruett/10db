import type { AccountId, ModelSetting } from '@10db/contracts';
import { Select, type ComboboxProps } from '@mantine/core';
import { useModels } from '../../daemon/model-queries';
import { ModelOptionLine } from './model-option-line';
import {
  CURRENT_SETTING_GROUP,
  isOlderModel,
  NO_SETTING,
  settingChoices,
  settingValue,
} from './model-setting-options';

interface Common {
  /** The field's label and accessible name. */
  readonly label: string;
  readonly description?: string;
  /** Whose models are offered: these accounts, or every account for null. */
  readonly accountIds: readonly AccountId[] | null;
  readonly value: ModelSetting | null;
  /** For a field inside a popover, whose list must stay inside it so choosing from the list does not close it. */
  readonly comboboxProps?: ComboboxProps;
  /** What to say when the saved value is a model these accounts do not offer, shown as the field's error. */
  readonly unofferedWarning?: string;
}

/** A field that must hold a setting, or one that can also hold none (an inherited role, a task with no override). */
export type ModelSettingSelectProps = Common &
  (
    | { readonly noneLabel: string; readonly onChange: (setting: ModelSetting | null) => void }
    | { readonly noneLabel?: undefined; readonly onChange: (setting: ModelSetting) => void }
  );

/** One dropdown for the setting used everywhere a model is chosen: Automatic, a tier, Top of tier or a model. */
export function ModelSettingSelect(props: ModelSettingSelectProps) {
  const models = useModels(null);
  const { groups, settings } = settingChoices({
    models: models.data ?? null,
    accountIds: props.accountIds,
    current: props.value,
    noneLabel: props.noneLabel,
  });
  const choose = (value: string | null) => {
    if (value === null) return;
    const setting = settings.get(value);
    if (setting === undefined) return;
    if (props.noneLabel !== undefined) props.onChange(setting);
    else if (setting !== null) props.onChange(setting);
  };
  const shown =
    props.value !== null
      ? settingValue(props.value)
      : props.noneLabel === undefined
        ? null
        : NO_SETTING;
  // The list has loaded and the saved model is not in it: it sits under Current Setting.
  const unoffered =
    models.data !== undefined &&
    props.value?.kind === 'model' &&
    groups.some((g) => g.group === CURRENT_SETTING_GROUP);
  return (
    <Select
      {...(unoffered && props.unofferedWarning !== undefined
        ? { error: props.unofferedWarning }
        : {})}
      label={props.label}
      {...(props.description === undefined ? {} : { description: props.description })}
      data={groups}
      value={shown}
      allowDeselect={false}
      renderOption={({ option, checked }) => {
        const setting = settings.get(option.value);
        const row =
          setting?.kind === 'model'
            ? models.data?.find((m) => m.model === setting.model)
            : undefined;
        return <ModelOptionLine label={option.label} older={isOlderModel(row)} checked={checked} />;
      }}
      {...(props.comboboxProps === undefined ? {} : { comboboxProps: props.comboboxProps })}
      onChange={choose}
    />
  );
}
