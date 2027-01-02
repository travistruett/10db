import { expect, it } from 'vitest';
import { foldCommands, folderCommand } from './app-commands';

// A start command that named its compose stack after the copy was once run in the builder's folder, where the
// name is empty, at every daemon start.
it("keeps a command that needs a copy's name out of the folder, and only that", () => {
  const inFolder = (command: string | null): boolean => folderCommand(command) !== null;
  for (const needs of [
    'APP="$TENDB_COPY_NAME" docker compose -p "$TENDB_COPY_NAME" up -d && scripts/wait.sh',
    'docker compose -p ${TENDB_COMPOSE_PROJECT} up -d',
    'scripts/up.sh "${TENDB_COPY_ID:?a copy only}"',
    foldCommands(null, 'make copy-up'),
  ])
    expect([needs, inFolder(needs)]).toEqual([needs, false]);
  for (const adapts of [
    'make up',
    'PORT="$PORT" pnpm dev',
    '# a copy is told $TENDB_COPY_NAME\nmake up',
    'docker compose -p "${TENDB_COPY_NAME:-app}" up -d',
    'if [ -n "$TENDB_COPY_ID" ]; then docker compose -p "$TENDB_COPY_NAME" up -d; else make up; fi',
    '[ -z "$TENDB_COPY_ID" ] && make up || make copy-up NAME="$TENDB_COPY_NAME"',
    'case "$TENDB_PLACE" in copy) make up NAME="$TENDB_COPY_NAME";; *) make up;; esac',
    foldCommands('make up', 'docker compose -p "$TENDB_COPY_NAME" up -d'),
  ])
    expect([adapts, inFolder(adapts)]).toEqual([adapts, true]);
});
