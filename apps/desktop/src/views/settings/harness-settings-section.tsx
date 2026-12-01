import { claudeHarnessNotes, parseClaudeHarnessSettings, type ProjectDto } from '@10db/contracts';
import { Alert, JsonInput, Stack, Text } from '@mantine/core';
import { CodexFeaturesCard } from './codex-features-card';
import { ClaudeEffectiveCard, CodexEffectiveCard } from './effective-settings-card';
import { HiddenFieldAlert } from './hidden-field-alert';
import { MONO_INPUT, useProjectFields } from './project-fields-state';
import { SettingRow, SettingsCard } from './setting-row';

const CLAUDE_HELP =
  "Claude Code's own settings, as in a settings.json file, given to every Claude lane of this project with --settings. Use it for what Claude Code reads only from settings, such as an experimental switch in env. 10db keeps its own values for the sandbox, permissions, auto mode and the hooks it adds, and for the env names it sets itself; everything else here is yours and wins over 10db's defaults. A key Claude Code doesn't know is kept, and Claude Code ignores it.";

const PLACEHOLDER = '{\n  "env": { "BASH_DEFAULT_TIMEOUT_MS": "300000" }\n}';

/** The env switch for Code Mode, whose REPL tool the guard has not reviewed (`CLAUDE_TOOLS_REVIEWED`). */
const CODE_MODE_ENV = 'CLAUDE_CODE_EXPERIMENTAL_CODE_MODE';

/** Whether settings the editor accepted switch Code Mode on or off. */
function setsCodeMode(text: string): boolean {
  const env = parseClaudeHarnessSettings(text)['env'];
  return typeof env === 'object' && env !== null && CODE_MODE_ENV in env;
}

/**
 * What 10db says about the typed settings: keys Claude Code doesn't list, keys whose value is 10db's, and a
 * switch that turns on a tool the guard can't judge.
 */
function ClaudeNotes({ text }: { readonly text: string }) {
  const notes = text.trim() === '' ? null : claudeHarnessNotes(text);
  if (notes?.invalid !== null) return null;
  return (
    <>
      {setsCodeMode(text) ? (
        <Alert color="yellow" title="10db can't judge Code Mode's REPL tool yet">
          A lane nobody is watching skips each REPL call, and one you are watching asks you about
          every call. Code Mode may also need a newer Claude Code than the one 10db runs.
        </Alert>
      ) : null}
      {notes.unknownKeys.length > 0 ? (
        <Alert color="yellow" title="Not in Claude Code's settings">
          {notes.unknownKeys.join(', ')}
        </Alert>
      ) : null}
      {notes.tendbKeys.length > 0 ? (
        <Alert color="yellow" title="Set by 10db, so its value is used">
          {notes.tendbKeys.join(', ')}
        </Alert>
      ) : null}
    </>
  );
}

/** The project's harness settings: Claude's as a JSON editor, Codex's as a switch per feature. */
export function HarnessSettingsSection({ project }: { readonly project: ProjectDto }) {
  const fields = useProjectFields(project, ['claudeHarnessSettings', 'codexFeatures']);
  const { values, set } = fields;
  const text = values.claudeHarnessSettings;
  const invalid = text.trim() === '' ? null : claudeHarnessNotes(text).invalid;
  return (
    <Stack gap="xl">
      <SettingsCard title="Claude" help={CLAUDE_HELP}>
        <SettingRow
          label="Claude Settings"
          description="JSON in Claude Code's settings format, for every Claude lane."
          stacked
          below={
            <Stack gap="xs">
              <ClaudeNotes text={text} />
              <Text size="xs" c="dimmed">
                Claude Code takes these on its command line, where other programs on this Mac can
                read them, so keep tokens and passwords out of env.
              </Text>
            </Stack>
          }
        >
          <JsonInput
            aria-label="Claude Settings"
            placeholder={PLACEHOLDER}
            autosize
            minRows={4}
            maxRows={24}
            formatOnBlur
            styles={MONO_INPUT}
            value={text}
            error={invalid ?? fields.errors.claudeHarnessSettings}
            // The input shows this in place of `error` once a blur finds the text isn't JSON.
            validationError={invalid ?? 'Not valid JSON'}
            onChange={(value) => {
              set({ claudeHarnessSettings: value });
            }}
          />
        </SettingRow>
      </SettingsCard>
      <ClaudeEffectiveCard
        text={text}
        onChange={(claudeHarnessSettings) => {
          set({ claudeHarnessSettings });
        }}
      />
      <CodexFeaturesCard
        switches={values.codexFeatures}
        onChange={(codexFeatures) => {
          set({ codexFeatures });
        }}
      />
      <CodexEffectiveCard switches={values.codexFeatures} />
      <HiddenFieldAlert fields={fields} />
    </Stack>
  );
}
