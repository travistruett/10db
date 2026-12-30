import type { Effort, ShapeModelOption } from '@10db/contracts';
import { Box, Button, Group, Menu, Text, Tooltip } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import { useState } from 'react';
import { useModels } from '../daemon/model-queries';
import { isOlderModel } from '../views/settings/model-setting-options';
import {
  chipLabel,
  effortLabel,
  effortRun,
  effortsOf,
  effortsOfAny,
  matching,
  nameOf,
  splitModels,
} from './model-menu-options';

/** The value of a radio item that picks null: a radio group holds text. */
const AUTOMATIC = '';

export interface ModelMenuProps {
  readonly offered: readonly ShapeModelOption[];
  /** The model the account's role resolves to; null before it is known. */
  readonly default: string | null;
  /** The model picked; null is the default. */
  readonly picked: string | null;
  /** The effort picked; null runs the model's own. */
  readonly effort: Effort | null;
  /** A turn runs or waits: a change takes effect between turns, so the chip is off and says so. */
  readonly busy: boolean;
  readonly pending?: boolean;
  /** The daemon's refusal, shown beside the chip. */
  readonly error?: string | null;
  readonly onPick: (model: string | null, effort: Effort | null) => void;
}

/**
 * Where a model menu opens: flipped to the other side of its chip or shifted when the window has no room. It does
 * not scroll: a submenu (Effort, More Models) is drawn inside the dropdown and would be clipped by it, and the
 * lists are short (More Models scrolls its own).
 */
export const MENU_FITS_WINDOW = { flip: true, shift: true } as const;

/**
 * The rows of a model menu: the models, an Effort submenu and More Models. They draw inside any `Menu.Dropdown`,
 * and a choice closes it.
 */
export function ModelMenuItems({
  offered,
  default: defaultModel,
  picked,
  effort,
  automatic,
  onPick,
}: Pick<ModelMenuProps, 'offered' | 'default' | 'picked' | 'effort' | 'onPick'> & {
  /**
   * Words for naming no model, where what runs is chosen later and per piece of work: a first item, picked
   * until a model is. The caller passes a null `default`, and Effort lists what any offered model has.
   */
  readonly automatic?: string;
}) {
  const models = useModels(null);
  const [query, setQuery] = useState('');
  const rows = new Map((models.data ?? []).map((row) => [row.model, row]));
  const inUse = picked ?? defaultModel;
  const efforts =
    inUse === null && automatic !== undefined
      ? effortsOfAny(
          offered.map((o) => o.model),
          rows,
        )
      : effortsOf(inUse, rows);
  // The effort the next turn runs on, which the submenu's label and its radio both show.
  const runs = effortRun(inUse, effort, rows);
  // With no model named, the effort is chosen where the model is.
  const automaticEffort = inUse === null && automatic !== undefined ? automatic : 'Automatic';
  const { main, more } = splitModels(offered, inUse);
  const found = matching(more, query, rows);

  const pickModel = (value: string): void => {
    const model = value === AUTOMATIC ? null : value;
    if (model === inUse) return;
    // The effort stays while the new model offers it, else the model's own; until the list is known
    // nothing says it doesn't, so it stays. Naming no model rules no effort out.
    const kept =
      effort !== null &&
      (model === null || rows.size === 0 || effortsOf(model, rows).includes(effort));
    onPick(model === defaultModel ? null : model, kept ? effort : null);
  };
  const pickEffort = (value: string): void => {
    const next = efforts.find((e) => e === value) ?? null;
    if (next !== effort) onPick(picked, next);
  };
  const item = (model: string) => (
    <Menu.RadioItem
      closeMenuOnClick
      key={model}
      value={model}
      {...(isOlderModel(rows.get(model)) ? { c: 'dimmed' } : {})}
    >
      {model === defaultModel ? `${nameOf(model, rows)} (default)` : nameOf(model, rows)}
    </Menu.RadioItem>
  );

  return (
    <>
      <Menu.Label>Model</Menu.Label>
      <Menu.RadioGroup value={inUse ?? AUTOMATIC} onChange={pickModel}>
        {automatic === undefined ? null : (
          <Menu.RadioItem closeMenuOnClick value={AUTOMATIC}>
            {automatic}
          </Menu.RadioItem>
        )}
        {main.map(item)}
      </Menu.RadioGroup>
      <Menu.Divider />
      <Menu.Sub openDelay={80} closeDelay={150}>
        <Menu.Sub.Target>
          <Menu.Sub.Item
            closeMenuOnClick={false}
            disabled={efforts.length === 0}
            rightSection={
              <Text size="xs" c="dimmed">
                {runs === null ? automaticEffort : effortLabel(runs)}
              </Text>
            }
          >
            Effort
          </Menu.Sub.Item>
        </Menu.Sub.Target>
        <Menu.Sub.Dropdown>
          <Menu.RadioGroup value={runs ?? AUTOMATIC} onChange={pickEffort}>
            <Menu.RadioItem closeMenuOnClick value={AUTOMATIC}>
              {automaticEffort}
            </Menu.RadioItem>
            {efforts.map((e) => (
              <Menu.RadioItem closeMenuOnClick key={e} value={e}>
                {effortLabel(e)}
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
        </Menu.Sub.Dropdown>
      </Menu.Sub>
      {more.length === 0 ? null : (
        <Menu.Sub openDelay={80} closeDelay={150}>
          <Menu.Sub.Target>
            <Menu.Sub.Item closeMenuOnClick={false}>More Models</Menu.Sub.Item>
          </Menu.Sub.Target>
          <Menu.Sub.Dropdown>
            <Menu.Search
              value={query}
              placeholder="Search models"
              onChange={(event) => {
                setQuery(event.currentTarget.value);
              }}
            />
            {found.length === 0 ? (
              <Text size="sm" c="dimmed" ta="center" py="xs">
                No model matches
              </Text>
            ) : (
              <Menu.RadioGroup value={inUse ?? ''} onChange={pickModel}>
                {found.map(item)}
              </Menu.RadioGroup>
            )}
          </Menu.Sub.Dropdown>
        </Menu.Sub>
      )}
    </>
  );
}

/**
 * The model and effort a conversation's next turn runs on, as one chip in the composer: a menu of the
 * account's models, an Effort submenu listing what the model in use offers, and More models, searchable.
 */
export function ModelMenu({
  offered,
  default: defaultModel,
  picked,
  effort,
  busy,
  pending = false,
  error = null,
  onPick,
}: ModelMenuProps) {
  const models = useModels(null);
  const [opened, setOpened] = useState(false);
  if (offered.length === 0) return null;

  const rows = new Map((models.data ?? []).map((row) => [row.model, row]));
  const inUse = picked ?? defaultModel;
  const off = busy || pending;

  return (
    // In a narrow bar the model's name is what shortens, to an ellipsis.
    <Group gap="xs" wrap="nowrap" miw={0}>
      {/* A disabled button hears no pointer, so the tooltip hangs on the span around the menu. */}
      <Tooltip label="Change the model between turns" disabled={!busy}>
        <Box component="span" miw={0}>
          <Menu
            opened={opened && !off}
            onChange={setOpened}
            position="top-start"
            middlewares={MENU_FITS_WINDOW}
            width={240}
            withinPortal
            closeOnItemClick={false}
          >
            <Menu.Target>
              <Button
                variant="subtle"
                color="gray"
                size="compact-sm"
                aria-label="Model and effort"
                disabled={off}
                maw="100%"
                rightSection={<IconChevronDown size={12} stroke={1.5} />}
              >
                {chipLabel(inUse, effort, rows)}
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              <ModelMenuItems
                offered={offered}
                default={defaultModel}
                picked={picked}
                effort={effort}
                onPick={onPick}
              />
            </Menu.Dropdown>
          </Menu>
        </Box>
      </Tooltip>
      {error === null ? null : (
        <Tooltip label={error} multiline maw={320}>
          <Text size="xs" c="red" lineClamp={1}>
            {error}
          </Text>
        </Tooltip>
      )}
    </Group>
  );
}
