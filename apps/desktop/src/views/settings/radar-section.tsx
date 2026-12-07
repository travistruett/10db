import {
  ResearchSearchMode,
  TellMe,
  type RadarSearchStatusDto,
  type RadarSettingsDto,
} from '@10db/contracts';
import {
  Alert,
  Group,
  NumberInput,
  SegmentedControl,
  Skeleton,
  Stack,
  Switch,
  Text,
} from '@mantine/core';
import { usePageGuide } from '../../shell/page-guide';
import { RADAR_GUIDE, RadarWorksGuide } from '../radar/radar-guide';
import { useAccounts } from '../../daemon/account-queries';
import {
  usePutRadarSettings,
  useRadarSearchStatus,
  useRadarSettings,
} from '../../daemon/radar-topic-queries';
import { AccountSelect } from './account-select';
import { ConnectionStatus, ConnectionTone } from './connection-status';
import { useDraft } from './settings-drafts';
import { SettingRow, SettingsCard } from './setting-row';
import { SettingsSectionKey } from './sections';
import { SettingsPageHeader } from './settings-page';

const TELL_ME_LABEL = {
  [TellMe.Actionable]: 'Something to Act On',
  [TellMe.Every]: 'Every Report',
} as const satisfies Record<TellMe, string>;

/** What each account's research runs can reach on the web: a one-line status beside its dot. */
const SEARCH_WORDS: Readonly<
  Record<ResearchSearchMode, { readonly tone: ConnectionTone; readonly label: string }>
> = {
  [ResearchSearchMode.Web]: { tone: ConnectionTone.Works, label: 'Web search' },
  [ResearchSearchMode.CodexLive]: { tone: ConnectionTone.Works, label: 'Live web search' },
  [ResearchSearchMode.FetchOnly]: { tone: ConnectionTone.Off, label: 'No web search' },
  [ResearchSearchMode.None]: { tone: ConnectionTone.Off, label: 'No web search' },
};

function SearchByAccount({ status }: { readonly status: RadarSearchStatusDto | undefined }) {
  return (
    <SettingsCard
      title="Search by Account"
      description="What a run can read on the web depends on the account it runs on. The judge checks each page and query. Live web search runs on OpenAI's servers, when a project's Web switch is on."
    >
      {status === undefined ? (
        <Skeleton height={20} m="md" />
      ) : status.accounts.length === 0 ? (
        <Text size="sm" c="dimmed" p="md">
          No account runs research yet.
        </Text>
      ) : (
        status.accounts.map((account) => {
          const words = SEARCH_WORDS[account.mode];
          return (
            <Group key={account.accountId} justify="space-between" wrap="nowrap" px="md" py="sm">
              <Text size="sm" fw={500} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                {account.label}
              </Text>
              <ConnectionStatus tone={words.tone} label={words.label} />
            </Group>
          );
        })
      )}
    </SettingsCard>
  );
}

/**
 * Settings › Radar (key `radar`, under App; `GET`/`PUT /settings/radar`): the schedule switch (stored as `paused`, shown inverted), the
 * account for topics that read several projects, the cap per run and when a report reaches the Inbox, held
 * for the page's Save bar; then each account's web search, read only.
 */
export function RadarSection() {
  const saved = useRadarSettings();
  const put = usePutRadarSettings();
  const accounts = useAccounts().data ?? [];
  const status = useRadarSearchStatus();
  const draft = useDraft<RadarSettingsDto>({
    saved: saved.data,
    save: (value) => put.mutateAsync(value),
  });
  const value = draft.value;
  const guide = usePageGuide(RADAR_GUIDE);
  const header = <SettingsPageHeader sectionKey={SettingsSectionKey.Radar} guide={guide.opener} />;
  if (saved.isError)
    return (
      <>
        {header}
        <Alert color="red" title="Couldn't load Radar's settings">
          {saved.error.message}
        </Alert>
      </>
    );
  if (value === undefined)
    return (
      <>
        {header}
        <Skeleton height={160} />
      </>
    );
  const set = (next: Partial<RadarSettingsDto>): void => {
    draft.set({ ...value, ...next });
  };
  return (
    <>
      {header}
      <RadarWorksGuide guide={guide} />
      <Stack gap="lg">
        <SettingsCard>
          <SettingRow
            label="Radar Schedule"
            description="Runs each topic on its schedule. Check always runs."
          >
            <Group justify="flex-end">
              <Switch
                aria-label="Radar Schedule"
                checked={!value.paused}
                onChange={(event) => {
                  set({ paused: !event.currentTarget.checked });
                }}
              />
            </Group>
          </SettingRow>
          <SettingRow
            label="Account for Topics Across Projects"
            description="Used by a topic that reads several projects; one that reads a single project uses that project's account."
          >
            <AccountSelect
              aria-label="Account for topics across projects"
              accounts={accounts}
              clearable
              placeholder="Unset: the topic's first project's account."
              value={value.everywhereAccountId}
              onChange={(next) => {
                set({ everywhereAccountId: accounts.find((a) => a.id === next)?.id ?? null });
              }}
            />
          </SettingRow>
          <SettingRow
            label="Cap per Run"
            description="A run stops at this many tokens and is marked failed."
          >
            <NumberInput
              aria-label="Cap per run"
              min={1}
              max={5000}
              allowDecimal={false}
              allowNegative={false}
              clampBehavior="strict"
              suffix="k tokens"
              value={Math.round(value.capTokens / 1000)}
              onChange={(next) => {
                if (typeof next === 'number') set({ capTokens: next * 1000 });
              }}
            />
          </SettingRow>
          <SettingRow
            label="Tell Me"
            description="A report with nothing to act on is still listed in Radar."
          >
            <Group justify="flex-end">
              <SegmentedControl
                size="xs"
                aria-label="Tell me"
                value={value.tellMe}
                data={Object.values(TellMe).map((tell) => ({
                  value: tell,
                  label: TELL_ME_LABEL[tell],
                }))}
                onChange={(next) => {
                  set({ tellMe: next === TellMe.Every ? TellMe.Every : TellMe.Actionable });
                }}
              />
            </Group>
          </SettingRow>
        </SettingsCard>
        <SearchByAccount status={status.data} />
      </Stack>
    </>
  );
}
