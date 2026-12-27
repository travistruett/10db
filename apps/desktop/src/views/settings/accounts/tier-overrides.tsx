import { type AccountId, type ModelRowDto, MODEL_TIERS, type ModelTier } from '@10db/contracts';
import { Select, Stack, Text } from '@mantine/core';
import { useModelOffers, useModels } from '../../../daemon/model-queries';
import { TIER_LABEL } from '../model-labels';
import { ModelOptionLine } from '../model-option-line';
import {
  isOlderModel,
  modelLabel,
  offeredModelGroups,
  unlistedLabel,
} from '../model-setting-options';
import type { AccountFormValues } from './account-form-values';

/** The select value of a tier left to 10db. A model's value carries a prefix, so no model ID can equal it. */
const AUTOMATIC = 'automatic';
const MODEL_PREFIX = 'model:';

function TierSelect({
  label,
  accountId,
  models,
  current,
  onChange,
}: {
  readonly label: string;
  readonly accountId: AccountId;
  readonly models: readonly ModelRowDto[];
  /** The model ID the tier is overridden to; empty for Automatic. */
  readonly current: string;
  readonly onChange: (model: string) => void;
}) {
  const groups = offeredModelGroups(models, [accountId], (m) => ({
    value: `${MODEL_PREFIX}${m.model}`,
    label: modelLabel(m),
  }));
  const listed = groups.some((g) => g.items.some((i) => i.value === `${MODEL_PREFIX}${current}`));
  // A saved override the account no longer offers stays listed and marked, so the field is never blank.
  const unlisted =
    current === '' || listed
      ? []
      : [
          {
            group: 'Current Setting',
            items: [
              {
                value: `${MODEL_PREFIX}${current}`,
                label: unlistedLabel(
                  current,
                  models.find((m) => m.model === current),
                  false,
                ),
              },
            ],
          },
        ];
  return (
    <Select
      label={label}
      data={[{ value: AUTOMATIC, label: 'Automatic' }, ...groups, ...unlisted]}
      value={current === '' ? AUTOMATIC : `${MODEL_PREFIX}${current}`}
      allowDeselect={false}
      renderOption={({ option, checked }) => (
        <ModelOptionLine
          label={option.label}
          older={isOlderModel(models.find((m) => `${MODEL_PREFIX}${m.model}` === option.value))}
          checked={checked}
        />
      )}
      onChange={(value) => {
        if (value === null) return;
        onChange(value.startsWith(MODEL_PREFIX) ? value.slice(MODEL_PREFIX.length) : '');
      }}
    />
  );
}

/**
 * One field per tier for the model the account runs there instead of 10db's automatic choice: a dropdown of
 * the models the account offers, grouped by tier. An account that has reported no list shows none.
 */
export function TierOverrides({
  accountId,
  values,
  onChange,
}: {
  readonly accountId: AccountId;
  readonly values: AccountFormValues;
  readonly onChange: (next: AccountFormValues) => void;
}) {
  const models = useModels(null);
  const offers = useModelOffers();
  const set = (tier: ModelTier, model: string) => {
    onChange({ ...values, tierOverrides: { ...values.tierOverrides, [tier]: model } });
  };
  const hasList = offers.data?.some((offer) => offer.accountId === accountId);
  if (models.data === undefined || !hasList) return null;
  return (
    <Stack gap="xs">
      <div>
        <Text size="sm" fw={500}>
          Model for Each Tier
        </Text>
        <Text size="xs" c="dimmed">
          Automatic lets 10db choose the model for each tier. Pick one to run that tier on it
          instead. A Frontier model left on Automatic follows the Capable one you pick.
        </Text>
      </div>
      {MODEL_TIERS.map((tier) => (
        <TierSelect
          key={tier}
          label={`${TIER_LABEL[tier]} model`}
          accountId={accountId}
          models={models.data}
          current={values.tierOverrides[tier]?.trim() ?? ''}
          onChange={(model) => {
            set(tier, model);
          }}
        />
      ))}
    </Stack>
  );
}
