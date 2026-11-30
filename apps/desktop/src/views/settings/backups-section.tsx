import type { OffsiteBackupStatus, OffsiteCopyResult } from '@10db/contracts';
import { Alert, Select } from '@mantine/core';
import { useOffsiteBackup, useSetOffsiteBackup } from '../../daemon/queries';
import { fromNow, useNow } from '../../shell/relative';
import { ConnectionStatus, ConnectionTone } from './connection-status';
import { HelpText } from './help-hint';
import { SettingRow, SettingsCard } from './setting-row';

/** The Select's value for copying turned off; no folder path is this. */
const OFF = 'off';

const COPY_TO = 'Copy Backups To';

function options(status: OffsiteBackupStatus): { value: string; label: string }[] {
  const found = status.found.map((f) => ({ value: f.path, label: `Google Drive (${f.label})` }));
  const saved = status.folder;
  const missing =
    saved !== null && !status.found.some((f) => f.path === saved)
      ? [{ value: saved, label: `${saved} (not found)` }]
      : [];
  return [{ value: OFF, label: 'Off' }, ...found, ...missing];
}

function lastCopy(
  last: OffsiteCopyResult | null,
  now: number,
): { tone: ConnectionTone; label: string } {
  if (last === null) return { tone: ConnectionTone.Off, label: 'Not copied yet' };
  if (!last.ok)
    return {
      tone: ConnectionTone.NeedsYou,
      label: `Last copy failed: ${last.message ?? 'no reason given'}`,
    };
  const note = last.message === null ? '' : ` · ${last.message}`;
  return { tone: ConnectionTone.Works, label: `Copied ${fromNow(last.at, now)}${note}` };
}

function description(status: OffsiteBackupStatus): string {
  if (status.folder === null && status.found.length === 0)
    return 'No Google Drive folder is on this Mac. Install Google Drive for desktop to copy backups off it.';
  return 'Each night, after the backup on this Mac, 10db copies it here.';
}

/**
 * Settings › Backups (key `backups`, under App; `GET`/`PUT /settings/offsite-backup`): one card. Copy Backups
 * To offers Off, each Google Drive folder the daemon found, and a saved folder it no longer finds as
 * "<path> (not found)". A pick saves at once, and the daemon's refusal shows as a red Alert. While a folder is
 * set, the last copy shows under it in the tone every Settings failure uses: works, needs you, or off.
 * What's Copied lists, behind its help, what never leaves the Mac.
 */
export function BackupsSection() {
  const status = useOffsiteBackup();
  const setFolder = useSetOffsiteBackup();
  const now = useNow();
  const data = status.data;
  // The last copy shows only while copying is on.
  const folder = data?.folder ?? null;
  const shown = data === undefined || folder === null ? null : lastCopy(data.last, now);
  return (
    <SettingsCard>
      <SettingRow
        label={COPY_TO}
        {...(data === undefined ? {} : { description: description(data) })}
        below={
          <>
            {shown === null ? null : <ConnectionStatus tone={shown.tone} label={shown.label} />}
            {setFolder.isError ? (
              <Alert color="red" variant="light" mt="xs">
                {setFolder.error.message}
              </Alert>
            ) : null}
          </>
        }
      >
        <Select
          aria-label={COPY_TO}
          value={data === undefined ? null : (data.folder ?? OFF)}
          data={data === undefined ? [] : options(data)}
          allowDeselect={false}
          disabled={data === undefined || setFolder.isPending}
          onChange={(value) => {
            if (value === null) return;
            setFolder.mutate(value === OFF ? null : value);
          }}
        />
      </SettingRow>
      <SettingRow
        stacked
        label="What's Copied"
        description="The nightly database backup, with sign-ins and review links removed, and your notes folder."
        help={
          <>
            <HelpText>
              Copied: the newest nightly database backup (the last few are kept) and{' '}
              {data?.notesFolder ?? 'your notes folder'}. Files deleted from your notes stay in the
              copy.
            </HelpText>
            <HelpText>
              Not copied: accounts, tokens and sign-ins, anything in the Keychain, review links,
              push subscriptions, and your repos.
            </HelpText>
            <HelpText>Files here sync to your Google account.</HelpText>
          </>
        }
      >
        {null}
      </SettingRow>
    </SettingsCard>
  );
}
