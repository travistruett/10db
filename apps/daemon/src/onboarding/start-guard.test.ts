import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ProjectDto } from '@10db/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createGit } from '../git';
import { createTempRepo, isolatedGitEnv, type TempDir } from '../../test/fixtures';
import { draftProjectFile } from './draft-rule';
import { readRepoFacts } from './repo-facts';
import { startGuard } from './start-guard';

// The fixed-name guard on real repositories: files committed to a real git repo, read by Notice, drafted. A
// compose stack a copy starts under the builder's own project name takes the builder's running stack over, so each
// case here that Notice could mistake for copy-aware must name the stack as fixed.

const SHOP = 'name: shop\nservices:\n  web:\n    ports: ["8800:80"]\n';
// Ampsio's own Makefile as far as `up`: the copy branch is `ifdef IN_COPY`, which `TENDB_COPY_ID` sets.
const AMPSIO_MAKEFILE = `.PHONY: up watch db-prepare down logs ps test t gate check-changed migrate copy-teardown dev-login eval test-frontend test-frontend-e2e cleanup-frontend-e2e shell lint migration api-client format-backend format-frontend backend-lock frontend-lock email-layout db-credentials db-prepare-remote db-check-remote vercel-db-env staging staging-check staging-seed setup editor-env editor-extensions

# Lanes cannot stat or read the private .env. Compose uses the example for both
# interpolation and service environments there. The declared project name amps lets
# exec find the running stack even if values differ, unless the project name is overridden.
# Start the shared stack and run db-prepare from the builder's shell. Copies use their own app below.
ifeq ($(TENDB_SANDBOX),1)
ENV_FILE_TARGET :=
export COMPOSE_ENV_FILES := .env.example
export AMPS_COMPOSE_ENV_FILE := .env.example
else
ENV_FILE_TARGET := .env
endif

# 10db separate copies. 10db runs a task in its own worktree of build and tells every command it
# runs TENDB_PLACE, folder or copy, and in a copy TENDB_COPY_ID, twelve lowercase hex digits. The
# running stack holds the builder's folder, so in a copy the backend targets run in one-off containers on the copy's own files and
# its own databases, amps_lane_<id> and amps_test_lane_<id>_<run> (amps/tendb_copy.py, which
# refuses an id of any other shape). Up/down and browser E2E use a private app project.
# Eval and API generation read this checkout. Dependency and lockfile updates stay folder-only.
# Compose reads the example environment in a copy.
# An older 10db sends no TENDB_PLACE; then a non-empty id says copy (an empty one is not a copy).
ifeq ($(TENDB_PLACE),copy)
IN_COPY := 1
else ifeq ($(origin TENDB_PLACE),undefined)
ifneq ($(strip $(TENDB_COPY_ID)),)
IN_COPY := 1
endif
endif
ifdef IN_COPY
ENV_FILE_TARGET :=
export COMPOSE_ENV_FILES := .env.example
export AMPS_COMPOSE_ENV_FILE := .env.example
REFUSE_IN_COPY = @echo "refusing: 10db copies don't support make $@; run it in the builder's folder" >&2; exit 2
endif

# Compose reads .env; create it from the development values when it is missing.
.env:
\tcp .env.example .env

# A bind mount's contents are not part of Compose's service configuration hash. \`make up\` starts the
# stateful services, the backend, the frontend and the proxy; \`make up EXTRAS=1\` adds the worker (queued
# background tasks) and Mailpit (local mail), the compose profile \`extras\`.
up: export AMPS_PROXY_CONFIG_SHA256 = $(word 1,$(shell shasum -a 256 amps/proxy/nginx.conf))
up: $(ENV_FILE_TARGET)
ifdef IN_COPY
\t@python3 amps/tendb_copy.py up
else
\tdocker compose $(if $(filter 1,$(EXTRAS)),--profile extras) up -d
\t@$(if $(filter 1,$(EXTRAS)),:,echo "worker and mailpit off; make up EXTRAS=1")
endif

`;

let repo: TempDir | null = null;
afterEach(() => {
  repo?.cleanup();
  repo = null;
});

/** The draft Notice makes of files committed as given. */
async function drafted(files: Record<string, string>, start: string, teardown: string | null) {
  repo = createTempRepo();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo.path, path)), { recursive: true });
    writeFileSync(join(repo.path, path), text);
  }
  const env = isolatedGitEnv();
  execFileSync('git', ['add', '-A'], { cwd: repo.path, env, stdio: 'pipe' });
  execFileSync('git', ['commit', '-q', '-m', 'files'], { cwd: repo.path, env, stdio: 'pipe' });
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo.path, env }).toString().trim();
  const project = {
    repoPath: repo.path,
    areas: [],
    previewCommand: null,
    appStartCommand: start,
    devLoginCommand: null,
    copyTeardownCommand: teardown,
    copiesRunApp: false,
  } as unknown as ProjectDto;
  const facts = await readRepoFacts(
    { git: createGit() },
    project,
    sha,
    new AbortController().signal,
  );
  return draftProjectFile(facts);
}

/** The stack name the draft says a copy would take over. */
const fixedName = async (files: Record<string, string>, start = 'make up') =>
  (await drafted(files, start, null)).fixedComposeName;

const COMPOSE_UP = '\tdocker compose up -d\n';

describe('the fixed compose name guard', () => {
  it.each<[string, Record<string, string>, string?]>([
    ['mkdir -p is not a project name', { Makefile: `up:\n\tmkdir -p tmp\n${COMPOSE_UP}` }],
    [
      'next dev -p is not a project name',
      { Makefile: `up:\n\tdocker compose up -d && next dev -p 3000\n` },
    ],
    ["-p with the builder's own name", { Makefile: 'up:\n\tdocker compose -p shop up -d\n' }],
    [
      'a comment naming the copy variables',
      {
        Makefile: `# TENDB_PLACE=copy ifdef TENDB_COPY_ID\nIN_COPY := 1 # TENDB_COPY_ID\nup:\n${COMPOSE_UP}`,
      },
    ],
    [
      'a copy test that gates only dev-login',
      {
        Makefile: `up:\n${COMPOSE_UP}dev-login:\nifdef TENDB_COPY_ID\n\tdocker exec x login\nendif\n`,
      },
    ],
    [
      'a start that runs an extensionless script',
      { Makefile: 'up:\n\t./bin/up\n', 'bin/up': '#!/bin/sh\ndocker compose up -d\n' },
    ],
    ['a sub-make in another folder', { Makefile: 'up:\n\t$(MAKE) -C infra up\n' }],
    [
      'a script that runs a second script',
      {
        Makefile: 'up:\n\tbash scripts/up.sh\n',
        'scripts/up.sh': 'if [ -n "$TENDB_COPY_ID" ]; then :; fi\nbash scripts/inner.sh\n',
        'scripts/inner.sh': 'docker compose up -d\n',
      },
    ],
    [
      'a package script that runs make',
      { Makefile: `up:\n${COMPOSE_UP}`, 'package.json': '{"scripts":{"up":"make up"}}' },
      'npm run up',
    ],
    [
      'a pinned -p beside a TENDB test',
      {
        Makefile:
          'up:\n\t@[ -n "$(TENDB_COPY_ID)" ] && echo copy\n\tdocker compose -p shop up -d\n',
      },
    ],
    [
      '-p through a variable holding a literal',
      { Makefile: 'P := shop\nup:\n\tdocker compose -p $(P) up -d\n' },
    ],
    [
      'a variable holding the whole compose command',
      { Makefile: 'DC := docker compose -p shop\nup:\n\t$(DC) up -d\n' },
    ],
    [
      '-p on a continued line',
      {
        Makefile:
          'up:\n\t@[ -n "$(TENDB_COPY_ID)" ] && echo copy\n\tdocker compose \\\n\t  -p shop up -d\n',
      },
    ],
    [
      'COMPOSE_PROJECT_NAME exported by a script',
      {
        Makefile: 'up:\n\t@[ -n "$(TENDB_COPY_ID)" ] && echo copy\n\tbash scripts/up.sh\n',
        'scripts/up.sh': 'export COMPOSE_PROJECT_NAME=shop\ndocker compose up -d\n',
      },
    ],
    [
      'an override of COMPOSE_PROJECT_NAME',
      {
        Makefile:
          'override COMPOSE_PROJECT_NAME := shop\nup:\n\t@[ -n "$(TENDB_COPY_ID)" ] && echo copy\n\tdocker compose up -d\n',
      },
    ],
    [
      'COMPOSE_PROJECT_NAME inline on the recipe line',
      {
        Makefile:
          'up:\n\t@[ -n "$(TENDB_COPY_ID)" ] && echo copy\n\tCOMPOSE_PROJECT_NAME=shop docker compose up -d\n',
      },
    ],
    ['-p from a variable no copy sets', { Makefile: 'up:\n\tdocker compose -p $(STACK) up -d\n' }],
    ['a command word that is an unset variable', { Makefile: 'up:\n\t$(DC) up -d\n' }],
    ['another runner', { Makefile: 'up:\n\tjust up\n' }],
    [
      'a script that runs make',
      { Makefile: 'up:\n\tbash scripts/up.sh\n', 'scripts/up.sh': 'make -C infra up\n' },
    ],
    [
      'a copy variable named only in a trailing comment',
      {
        Makefile: `IN_COPY := 1 # TENDB_COPY_ID\nup:\nifdef IN_COPY\n${COMPOSE_UP}else\n${COMPOSE_UP}endif\n`,
      },
    ],
  ])('names the stack when it reads %s as fixed', async (_name, files, start) => {
    expect(await fixedName({ 'docker-compose.yml': SHOP, ...files }, start)).toBe('shop');
  });

  it('sees a stack name in a compose file that does not fit the schema, and in COMPOSE_PROJECT_NAME', async () => {
    // An empty `volumes:` once dropped the whole file, and the name with it.
    expect(
      await fixedName({
        'docker-compose.yml': 'name: shop\nvolumes:\nservices:\n  web:\n    ports: ["8800:80"]\n',
        Makefile: `up:\n${COMPOSE_UP}`,
      }),
    ).toBe('shop');
    expect(
      await fixedName({
        'docker-compose.yml': 'services:\n  web:\n    ports: ["8800:80"]\n',
        '.env': 'COMPOSE_PROJECT_NAME=shopenv\n',
        Makefile: `up:\n${COMPOSE_UP}`,
      }),
    ).toBe('shopenv');
    expect(
      await fixedName({
        'docker-compose.yml': 'services:\n  web:\n    ports: ["8800:80"]\n',
        Makefile: `COMPOSE_PROJECT_NAME = shopmk\nup:\n${COMPOSE_UP}`,
      }),
    ).toBe('shopmk');
  });

  it('pins a stack by any project flag or COMPOSE_PROJECT_NAME in the start, however it is written', async () => {
    const bare = { 'docker-compose.yml': 'services:\n  web:\n    ports: ["8800:80"]\n' };
    const named = (makefile: string) => fixedName({ ...bare, Makefile: makefile });
    // A name no compose file gives, held in variables, built by a function or set from a shell variable.
    expect(await named('NAME := shop\nDC := docker compose -p $(NAME)\nup:\n\t$(DC) up -d\n')).toBe(
      'shop',
    );
    expect(await named('up:\n\tdocker compose -p $(shell echo shop) up -d\n')).not.toBeNull();
    expect(
      await named('up:\n\tN=shop; COMPOSE_PROJECT_NAME=$$N docker compose up -d\n'),
    ).not.toBeNull();
    expect(await named('up:\n\tdocker compose $(if $(CI),,-p shop) up -d\n')).not.toBeNull();
    // The flag glued to its value.
    expect(await named('up:\n\tdocker compose -pshop up -d\n')).toBe('shop');
    // A sub-make after `cd x &&` is still a sub-make.
    expect(
      await fixedName({ 'docker-compose.yml': SHOP, Makefile: 'up:\n\tcd infra && $(MAKE) up\n' }),
    ).toBe('shop');
    // A copy-aware name in another target says nothing of `up`.
    expect(
      await fixedName({
        'docker-compose.yml': SHOP,
        Makefile: `up:\n${COMPOSE_UP}dev-login:\n\tCOMPOSE_PROJECT_NAME=$(TENDB_COPY_NAME) docker compose exec web x\n`,
      }),
    ).toBe('shop');
    // A name with a default is one name, whole.
    expect(
      await fixedName({
        'docker-compose.yml': 'name: ${STACK:-amps}\nservices:\n  web:\n    ports: ["8800:80"]\n',
        Makefile: `up:\n${COMPOSE_UP}`,
      }),
    ).toBe('${STACK:-amps}');
  });

  it('stops expanding a Makefile that multiplies its variables, and reads the start as unread', () => {
    const refs = (name: string) => Array.from({ length: 30 }, () => `$(${name})`).join('');
    const makefile = [
      'L0 := aaaaaaaaaa',
      ...[1, 2, 3, 4, 5].map((n) => `L${String(n)} := ${refs(`L${String(n - 1)}`)}`),
      // A definition that names itself would only grow.
      'A := $(A) more',
      'up:',
      '\tdocker compose up -d $(L5)',
    ].join('\n');
    const started = Date.now();
    const guard = startGuard({
      makefile,
      scripts: {},
      files: new Set(['Makefile']),
      scriptTexts: new Map(),
      command: 'make up',
    });
    expect(guard.unread).toBe(true);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("reads a start that branches on a copy variable as copy-aware, Ampsio's own included", async () => {
    const files = { 'docker-compose.yml': SHOP };
    expect(
      await fixedName({
        ...files,
        Makefile: 'up:\n\tdocker compose -p "$(TENDB_COPY_NAME)" up -d\n',
      }),
    ).toBeNull();
    // A name from a variable a copy sets is the copy's, resolved through the Makefile's own.
    expect(
      await fixedName({
        ...files,
        Makefile: 'P := $(TENDB_COPY_NAME)\nup:\n\tdocker compose -p $(P) up -d\n',
      }),
    ).toBeNull();
    // An install before it is not another runner.
    expect(
      await fixedName({
        ...files,
        Makefile: 'up:\n\tpnpm install\n\tdocker compose -p $(TENDB_COPY_NAME) up -d\n',
      }),
    ).toBeNull();
    expect(
      await fixedName({
        ...files,
        Makefile: AMPSIO_MAKEFILE,
        'amps/tendb_copy.py':
          'import os\nidentifier = os.environ["TENDB_COPY_ID"]\nrun(["docker", "compose", "--project-name", f"amps-e2e-{identifier}", "up"])\n',
      }),
    ).toBeNull();
    // The name handed to the command in a variable; a name written out in the same script still pins.
    const script = (name: string) =>
      `import os\nproject = os.environ["TENDB_COMPOSE_PROJECT"]\nrun(["docker", "compose", "--project-name", ${name},\n     "up", "-d"])\n`;
    const named = (name: string) =>
      fixedName({ ...files, Makefile: AMPSIO_MAKEFILE, 'amps/tendb_copy.py': script(name) });
    expect(await named('project')).toBeNull();
    expect(await named('"shop"')).toBe('shop');
    // Handed to a function, or kept on an object: not written out, so not a pin.
    const wrapped = (text: string) =>
      fixedName({
        ...files,
        Makefile: AMPSIO_MAKEFILE,
        'amps/tendb_copy.py': `import os\n${text}`,
      });
    const RUN = '["docker", "compose", "-p", project, *args]';
    const helper = (name: string) =>
      `def compose(project, *args):\n    run(${RUN})\ncompose(${name}, "up", "-d")\n`;
    expect(await wrapped(helper('os.environ["TENDB_COMPOSE_PROJECT"]'))).toBeNull();
    const kept = (name: string) =>
      `port = os.environ["TENDB_PORT"]\nself.project = ${name}\nrun(["docker", "compose", "-p", self.project, "up"])\n`;
    expect(await wrapped(kept('os.environ["TENDB_COMPOSE_PROJECT"]'))).toBeNull();
    expect(await wrapped(kept('"shop"'))).not.toBeNull();
    // Orgtools' own: the start command names a script, which sources the one that names the stack.
    const orgtools = (name: string) =>
      fixedName(
        {
          ...files,
          'scripts/app-up.sh':
            '#!/bin/bash\nset -euo pipefail\nsource "$(dirname "${BASH_SOURCE[0]}")/lib/tendb-copy.sh"\ntendb_compose up -d --build >&2\n',
          'scripts/lib/tendb-copy.sh': `tendb_compose() {\n  docker compose \\\n    -p ${name} \\\n    -f docker-compose.yml "$@"\n}\n`,
        },
        'bash scripts/app-up.sh',
      );
    expect(await orgtools('"$TENDB_COPY_PROJECT"')).toBeNull();
    expect(await orgtools('shop')).toBe('shop');
  });
});

describe('what a copy’s teardown may delete of the builder’s own stack', () => {
  const volumes = (volume: string): string =>
    `services:\n  db:\n    image: postgres\n    volumes: ["pgdata:/data"]\nvolumes:\n  pgdata:${volume}\n`;
  const NAMED = volumes('\n    name: shop-pgdata');
  const RENAMED = 'volumes:\n  pgdata:\n    name: ${TENDB_COPY_NAME:?}-pgdata\n';
  const STACK = `name: shop\n${volumes('')}`;
  const UP = 'docker compose -p "$TENDB_COPY_NAME"';
  const python = (...lines: string[]): Record<string, string> => ({
    'bin/gone.py': ['import os', 'port = os.environ["TENDB_PORT"]', ...lines, ''].join('\n'),
  });
  const COPY_PY = 'name = os.environ["TENDB_COMPOSE_PROJECT"]';
  const HANDED = 'def down(name):\n    run(["docker", "compose", "-p", name, "down", "-v"])';
  const HANDED_BY_NAME = HANDED.replace('(name)', '(quiet, name)');
  const LISTED_PS = 'run(["docker", "compose", "-p", name, "ps"])';
  const BASE = 'base = ["docker", "compose"]';
  const LISTED = 'run(["docker", "compose", "-p", name, "down",  # the lot\n     "--volumes"])';

  it.each<[string, string, string, Record<string, string>, string | null]>([
    ['a teardown with -v', NAMED, `${UP} down -v`, {}, 'shop-pgdata'],
    ['joined flags', NAMED, `${UP} down -tv`, {}, 'shop-pgdata'],
    ['flags in a variable', NAMED, `${UP} down $FLAGS`, {}, 'shop-pgdata'],
    [
      'a target',
      NAMED,
      'make gone',
      { Makefile: `gone:\n\t${UP} down --volumes\n` },
      'shop-pgdata',
    ],
    ['a script', NAMED, 'python3 bin/gone.py', python(COPY_PY, LISTED), 'shop-pgdata'],
    ['a script Notice cannot see', NAMED, 'bash bin/gone.sh', {}, 'shop-pgdata'],
    ['a teardown that keeps volumes', NAMED, `${UP} down --remove-orphans`, {}, null],
    ['an external volume', volumes('\n    external: true'), `${UP} down -v`, {}, null],
    ['a volume compose names', volumes(''), `${UP} down -v`, {}, null],
    [
      'a volume named for the copy',
      volumes('\n    name: ${COMPOSE_PROJECT_NAME}-pgdata'),
      `${UP} down -v`,
      {},
      null,
    ],
    [
      'a rename in a file the teardown loads after it',
      NAMED,
      `${UP} -f docker-compose.yml -f docker-compose.copy.yml down -v`,
      { 'docker-compose.copy.yml': RENAMED },
      null,
    ],
    [
      'a rename in a file the teardown does not load',
      NAMED,
      `${UP} down -v`,
      { 'docker-compose.test.yml': RENAMED, 'other/docker-compose.yml': RENAMED },
      'shop-pgdata',
    ],
    [
      'a shared volume in a file the teardown does not load',
      volumes(''),
      `${UP} down -v`,
      { 'deploy/docker-compose.prod.yml': NAMED },
      null,
    ],
    [
      'COMPOSE_FILE set in an env file',
      volumes(''),
      `${UP} down -v`,
      { 'docker-compose.dev.yml': NAMED, '.env.example': 'COMPOSE_FILE=docker-compose.dev.yml\n' },
      'shop-pgdata',
    ],
    [
      'a file that includes others',
      `include: [db.yml]\n${STACK}`,
      `${UP} down -v`,
      {},
      'the volumes',
    ],
    ['a stack not named for the copy', STACK, 'docker compose down -v', {}, 'the stack shop'],
    ['a pinned stack', volumes(''), 'docker compose -p shop down -v', {}, 'the stack shop'],
    ['the folder’s own stack', volumes(''), 'docker compose down -v', {}, null],
    [
      'a second down that names no stack',
      STACK,
      `${UP} down -v; docker compose down -v`,
      {},
      'the stack shop',
    ],
    [
      'a test of a copy variable beside a down that names no stack',
      STACK,
      '[ -n "$TENDB_COPY_ID" ] && echo copy; docker compose down -v',
      {},
      'the stack shop',
    ],
    [
      'a named stack and a script Notice cannot see',
      STACK,
      'bash bin/gone.sh',
      {},
      'the stack shop',
    ],
    [
      'a script whose stack is written out',
      volumes(''),
      'python3 bin/gone.py',
      python('name = "shop"', LISTED),
      'the stack name,',
    ],
    [
      'a script whose stack is the copy’s',
      STACK,
      'python3 bin/gone.py',
      python(COPY_PY, LISTED),
      null,
    ],
    [
      'docker volume rm',
      volumes(''),
      `${UP} down; docker volume rm shop_pgdata`,
      {},
      'shop_pgdata',
    ],
    [
      'docker volume rm of the copy’s',
      STACK,
      'docker volume rm "${TENDB_COPY_NAME}_pgdata"',
      {},
      null,
    ],
    [
      'volumes picked by the copy’s stack',
      STACK,
      'docker volume ls -q --filter "name=$TENDB_COPY_NAME" | xargs docker volume rm',
      {},
      null,
    ],
    // Ampsio's own: the name comes from a function handed what another reads from the environment.
    [
      'a volume a function names for the copy',
      volumes(''),
      'python3 bin/gone.py',
      python(
        'def copy_id() -> str:',
        '    found = os.environ.get("TENDB_COPY_ID", "")',
        '    return found',
        'def uploads(identifier: str, kind: str = "uploads") -> str:',
        '    return f"amps-copy-uploads-{identifier}"',
        'identifier = copy_id()',
        'run(["docker", "volume", "rm", uploads(identifier)])',
      ),
      null,
    ],
    [
      'a volume a function names for everyone',
      volumes(''),
      'python3 bin/gone.py',
      python(
        'def uploads() -> str:',
        '    return "shop_uploads"',
        'def other() -> str:',
        '    return os.environ["TENDB_COPY_ID"]',
        'run(["docker", "volume", "rm", uploads()])',
      ),
      'uploads()',
    ],
    ['docker volume prune', volumes(''), 'docker volume prune -af', {}, 'prunes volumes'],
    [
      'compose held in a variable, with no stack at its down',
      STACK,
      `COMPOSE="docker compose"; $COMPOSE -p "$TENDB_COPY_NAME" ps; $COMPOSE down -v`,
      {},
      'the stack shop',
    ],
    [
      'compose held in a variable with the copy’s stack',
      STACK,
      `COMPOSE="${UP.replaceAll('"', '')}"; $COMPOSE down -v 2>"$LOG"`,
      {},
      null,
    ],
    [
      'a list with no stack at its down',
      STACK,
      'python3 bin/gone.py',
      python(COPY_PY, BASE, 'run(base + ["-p", name, "ps"])', 'run(base + ["down", "-v"])'),
      'the stack shop',
    ],
    [
      'a list the copy’s stack is added to',
      STACK,
      'python3 bin/gone.py',
      python(COPY_PY, BASE, 'base += ["-p", name]', 'run(base + ["down", "-v"])'),
      null,
    ],
    [
      'a stack handed to a function in plain text',
      volumes(''),
      'python3 bin/gone.py',
      python(HANDED, 'down("shop")'),
      'the stack name',
    ],
    [
      'a stack handed to a function from the copy’s variable',
      STACK,
      'python3 bin/gone.py',
      python(HANDED, 'down(os.environ["TENDB_COMPOSE_PROJECT"])'),
      null,
    ],
    [
      'a stack handed over by its name in plain text',
      STACK,
      'python3 bin/gone.py',
      python(HANDED_BY_NAME, 'down(name="shop", quiet=os.environ["TENDB_PORT"])'),
      'the stack',
    ],
    [
      'a written-out stack beside another function’s argument',
      STACK,
      'python3 bin/gone.py',
      python(
        'name = "shop"',
        'def note(name): print(name)',
        'note(os.environ["TENDB_PORT"])',
        LISTED,
      ),
      'the stack',
    ],
    [
      'a down of the copy’s stack and one of its folder’s',
      volumes(''),
      `${UP} down -v; docker compose down -v`,
      {},
      null,
    ],
    [
      'a function called down that names no stack, on one line',
      STACK,
      'bash bin/gone.sh',
      { 'bin/gone.sh': `up() { ${UP} up -d; }\ndown() { docker compose down -v; }\ndown\n` },
      'the stack shop',
    ],
    [
      'the copy’s stack beside another library’s argument of its name',
      STACK,
      'python3 bin/gone.py',
      python(COPY_PY, 'client = Client(name="acme-dev")', LISTED),
      null,
    ],
    [
      'a stack handed over from outside the script',
      volumes(''),
      'python3 bin/gone.py',
      python(HANDED, 'down(sys.argv[1])'),
      "can't tell which stack",
    ],
    [
      'a volumes flag added to a list that names no stack',
      STACK,
      'python3 bin/gone.py',
      python(COPY_PY, LISTED_PS, 'cmd = ["docker", "compose", "down"]', 'cmd.append("-v")'),
      'the stack shop',
    ],
    [
      'a JavaScript function that names no stack',
      STACK,
      'node bin/gone.mjs',
      {
        'bin/gone.mjs': `const name = process.env.TENDB_COPY_NAME;\nconst dc = (...a) => run("docker", ["compose", ...a]);\ndc("-p", name, "ps");\ndc("down", "-v");\n`,
      },
      'the stack shop',
    ],
    [
      'a function that names no stack',
      STACK,
      'bash bin/gone.sh',
      { 'bin/gone.sh': `dc() {\n  docker compose "$@"\n}\n${UP} ps\ndc down -v\n` },
      'the stack shop',
    ],
    [
      'a function that names the copy’s stack',
      STACK,
      'bash bin/gone.sh',
      { 'bin/gone.sh': `dc() {\n  ${UP} "$@"\n}\ndc down -v\n` },
      null,
    ],
    [
      'a rename the down itself does not load',
      NAMED,
      `${UP} -f docker-compose.yml -f docker-compose.copy.yml ps; ${UP} -f docker-compose.yml down -v`,
      { 'docker-compose.copy.yml': RENAMED },
      'shop-pgdata',
    ],
  ])('reads %s', async (_name, compose, teardown, files, lost) => {
    const { teardownRisk } = await drafted(
      { 'docker-compose.yml': compose, ...files },
      `${UP} up -d`,
      teardown,
    );
    expect(teardownRisk).toEqual(lost === null ? null : expect.stringContaining(lost));
  });
});
