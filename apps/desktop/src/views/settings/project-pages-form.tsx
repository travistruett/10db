import type { ProjectDto } from '@10db/contracts';
import { Stack, TextInput } from '@mantine/core';
import { PicturesStatus } from './pictures-status';
import { ReviewBuildsCard } from './review-builds-card';
import { MONO_INPUT, useProjectFields } from './project-fields-state';
import { ScreensMatrixField } from './screens-matrix-field';
import { HiddenFieldAlert } from './hidden-field-alert';
import { SettingRow, SettingsCard } from './setting-row';
import { AppCommandsCard } from './app-commands-card';

/** Where the app runs and how pictures of its pages are taken, saved as one patch of what changed. */
export function ProjectPagesForm({ project }: { readonly project: ProjectDto }) {
  const fields = useProjectFields(project, [
    'appUrl',
    'previewCommand',
    'appStartCommand',
    'migrateCommand',
    'devLoginCommand',
    'copiesRunApp',
    'copyTeardownCommand',
    'readySelector',
    'guestBuildCommand',
    'guestStartCommand',
    'guestLoginCommand',
    'guestTeardownCommand',
    'guestDocker',
    'guestBrowserHosts',
    'screens',
  ]);
  const { values, errors, set } = fields;
  return (
    <Stack gap="xl">
      <SettingsCard title="Your App">
        <SettingRow
          label="App Address"
          description="Where your dev server answers."
          help="Where your dev server answers, such as http://localhost:5173. The UI Workbench's Open in Browser opens a page's route here, and pictures of pages are taken here; an https server with a self-signed certificate gets no pictures."
        >
          <TextInput
            aria-label="App Address"
            placeholder="http://localhost:5173"
            styles={MONO_INPUT}
            value={values.appUrl}
            error={errors.appUrl}
            onChange={(e) => {
              set({ appUrl: e.currentTarget.value });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Preview Command"
          description="Starts your dev server while pages are open."
          help="Starts your dev server at the app address while pages are open in the UI Workbench, and stops it once they are finished or abandoned, so you never run it yourself. It runs under the gate's sandbox, which needs Allow localhost (Settings › Sandbox)."
        >
          <TextInput
            aria-label="Preview Command"
            placeholder="pnpm dev (optional)"
            styles={MONO_INPUT}
            value={values.previewCommand}
            error={errors.previewCommand}
            onChange={(e) => {
              set({ previewCommand: e.currentTarget.value });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Migrate Command"
          description="Applies new migrations to your dev database after a landing."
          help="Run by 10db in your project's folder under the gate's sandbox, with localhost allowed, when a landing brings migration files, such as pnpm db:migrate. Point it only at your dev database: it is your command, so if it reaches a remote database through Docker or its own config, 10db runs it there too. It should apply only what is pending, so running it twice is safe. A failure leaves one Inbox card with its output. Leave it blank and 10db asks once, then leaves migrating to you."
        >
          <TextInput
            aria-label="Migrate Command"
            placeholder="pnpm db:migrate (optional)"
            styles={MONO_INPUT}
            value={values.migrateCommand}
            error={errors.migrateCommand}
            onChange={(e) => {
              set({ migrateCommand: e.currentTarget.value });
            }}
          />
        </SettingRow>
      </SettingsCard>

      <AppCommandsCard project={project} fields={fields} />

      <ReviewBuildsCard fields={fields} />

      <SettingsCard title="Pictures of Pages" action={<PicturesStatus projectId={project.id} />}>
        <SettingRow
          label="Ready Selector"
          description="A page is ready when this shows."
          help="A CSS selector that shows once a page of your app has finished loading, such as [data-ready] or main h1. When it is set, a picture waits for it, for up to 15 s, instead of looking for loading indicators and animations. Set it when a loader or animation never goes away and your posts say the page was still loading. The page must still look the same in two shots a moment apart, so something that keeps changing, such as a ticking meter, still leaves it unsettled."
        >
          <TextInput
            aria-label="Ready Selector"
            placeholder="[data-ready] (optional)"
            styles={MONO_INPUT}
            value={values.readySelector}
            error={errors.readySelector}
            onChange={(e) => {
              set({ readySelector: e.currentTarget.value });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Screenshot Matrix"
          description="Each page is pictured in each viewport and theme."
          help="At most 4 pictures a route."
          stacked
        >
          <ScreensMatrixField
            value={values.screens}
            error={errors.screens}
            onChange={(screens) => {
              set({ screens });
            }}
          />
        </SettingRow>
      </SettingsCard>

      <HiddenFieldAlert fields={fields} />
    </Stack>
  );
}
