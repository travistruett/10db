import { TrustOverrides, type TrustSwitchKey } from '@10db/contracts';

/** How a project sets one item: Default follows All Projects, or On or Off here. */
export const Choice = { App: 'app', On: 'on', Off: 'off' } as const;
export type Choice = (typeof Choice)[keyof typeof Choice];

/** Default follows All Projects › Trust and says what that is now, when it is known. */
export function choices(appValue: boolean | undefined) {
  return [
    {
      value: Choice.App,
      label: appValue === undefined ? 'Default' : `Default · ${appValue ? 'On' : 'Off'}`,
    },
    { value: Choice.On, label: 'On' },
    { value: Choice.Off, label: 'Off' },
  ];
}

export function isChoice(value: string): value is Choice {
  return value === Choice.App || value === Choice.On || value === Choice.Off;
}

export function choiceOf(value: boolean | undefined): Choice {
  if (value === undefined) return Choice.App;
  return value ? Choice.On : Choice.Off;
}

/** `record` with `key` set to `value`, or without it when `value` is undefined (Default). */
function setOrClear<T>(
  record: Readonly<Record<string, T>>,
  key: string,
  value: T | undefined,
): Record<string, T> {
  const rest = Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
  return value === undefined ? rest : { ...rest, [key]: value };
}

/** The overrides with one switch set, or removed for As app; parsed, so only known keys go. */
export function withSwitch(
  overrides: TrustOverrides,
  key: TrustSwitchKey,
  value: boolean | undefined,
): TrustOverrides {
  const { plugins, ...switches } = overrides;
  return TrustOverrides.parse({
    ...setOrClear(switches, key, value),
    ...(plugins === undefined ? {} : { plugins }),
  });
}

/** The per-item records of the overrides: one plugin, MCP server, skill or connector each. */
export const ItemRecord = {
  Plugins: 'plugins',
  McpServers: 'mcpServers',
  Skills: 'skills',
  Connectors: 'connectors',
} as const;
export type ItemRecord = (typeof ItemRecord)[keyof typeof ItemRecord];

/** The overrides with one item set, or removed for Default; no record key once none is left in it. */
export function withItem(
  overrides: TrustOverrides,
  field: ItemRecord,
  key: string,
  value: boolean | undefined,
): TrustOverrides {
  const { [field]: record, ...rest } = overrides;
  const next = setOrClear(record ?? {}, key, value);
  return TrustOverrides.parse(Object.keys(next).length === 0 ? rest : { ...rest, [field]: next });
}

/** How one item is switched in this project's overrides; undefined is Default. */
export function itemValue(
  overrides: TrustOverrides | undefined,
  field: ItemRecord,
  key: string,
): boolean | undefined {
  const record: Readonly<Record<string, boolean>> | undefined = overrides?.[field];
  return record?.[key];
}

export function boolOf(choice: Choice): boolean | undefined {
  if (choice === Choice.App) return undefined;
  return choice === Choice.On;
}
