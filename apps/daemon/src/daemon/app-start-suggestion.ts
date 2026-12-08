import { SettingField, type SettingSuggestion } from '@10db/contracts';
import { conventionalCommands } from './command-conventions';

// The app's start command the Workbench setup suggests: the repository's own make target or script that
// brings the stack up, or the Compose file that defines it. Read from the base commit's files only;
// nothing runs.

const MAKEFILES = ['Makefile', 'makefile', 'GNUmakefile'] as const;
const COMPOSE_FILES = [
  'compose.yaml',
  'compose.yml',
  'docker-compose.yaml',
  'docker-compose.yml',
] as const;

/** Said with the suggestion: when 10db runs it, and what it may open. */
export const APP_START_NOTE =
  'Run once when the app address does not answer before a picture or a sign-in, with Docker allowed; Docker Desktop is opened first when it is stopped';

/** A manifest that is not JSON names no script. */
function parsedOrNull(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The start command the repository points at, or null when it names none. */
export async function suggestAppStart(
  files: readonly string[],
  read: (path: string) => Promise<string | null>,
): Promise<SettingSuggestion | null> {
  const makefile = MAKEFILES.find((name) => files.includes(name));
  const manifest = files.includes('package.json') ? await read('package.json') : null;
  const { appStartCommand } = conventionalCommands({
    makefile: makefile === undefined ? null : await read(makefile),
    packageJson: parsedOrNull(manifest),
    lockfiles: files,
  });
  if (appStartCommand !== null) {
    const name = appStartCommand.split(' ').at(-1) ?? '';
    return {
      field: SettingField.AppStartCommand,
      value: appStartCommand,
      source: appStartCommand.startsWith('make ')
        ? `from ${makefile ?? 'Makefile'}: the ${name} target`
        : `from package.json: the ${name} script`,
      note: APP_START_NOTE,
    };
  }
  const compose = COMPOSE_FILES.find((name) => files.includes(name));
  if (compose === undefined) return null;
  return {
    field: SettingField.AppStartCommand,
    value: 'docker compose up -d',
    source: `from ${compose}: it defines the stack`,
    note: APP_START_NOTE,
  };
}
