import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { AgentTool, CODEX_VERIFIED_ON, ensureAgent } from '../src/environment';
import { importClosure } from './codex-closure';
import { checkGeneratedSizes, FIXTURES_DIR } from './codex-fixture-limits';
import { encodeFixtures, sampleInstances } from './codex-samples';
import { formatStamp, GENERATED_DIR, hashTree, STAMP_FILE } from './codex-stamp';

// Writes `src/sessions/codex-generated/` from the pinned Codex: the generated protocol types 10db
// reads, and a STAMP the gate's drift step checks. Run on a Mac with the network:
// `pnpm --filter @10db/daemon generate:codex`.

/** Each generated type 10db's code or its protocol test imports; kept with every file it imports. */
const CODEX_SEED_TYPES = [
  'InitializeParams',
  'InitializeResponse',
  'WebSearchMode',
  'v2/AccountRateLimitsUpdatedNotification',
  'v2/AgentMessageDeltaNotification',
  'v2/ApprovalsReviewer',
  'v2/AskForApproval',
  'v2/CommandExecutionOutputDeltaNotification',
  'v2/CommandExecutionRequestApprovalParams',
  'v2/ConfigReadResponse',
  'v2/GetAccountRateLimitsResponse',
  'v2/GetAccountResponse',
  'v2/HooksListResponse',
  'v2/ItemCompletedNotification',
  'v2/ItemStartedNotification',
  'v2/ModelListResponse',
  'v2/ReasoningSummaryTextDeltaNotification',
  'v2/ReviewStartResponse',
  'v2/ServerRequestResolvedNotification',
  'v2/ThreadCompactStartResponse',
  'v2/ThreadResumeResponse',
  'v2/ThreadStartResponse',
  'v2/ThreadTokenUsageUpdatedNotification',
  'v2/ThreadTurnsListResponse',
  'v2/TurnCompletedNotification',
  'v2/TurnPlanUpdatedNotification',
  'v2/TurnStartResponse',
  'v2/TurnStartedNotification',
] as const;

/**
 * The generated JSON schema of each type a runtime schema in `codex-protocol.ts` reads. Each is
 * sampled into `fixtures/<Type>.json.gz`, which `codex-protocol.test.ts` reads.
 */
const RUNTIME_SCHEMAS = [
  'v1/InitializeResponse',
  'v2/GetAccountResponse',
  'v2/GetAccountRateLimitsResponse',
  'v2/AccountRateLimitsUpdatedNotification',
  'v2/ModelListResponse',
  'v2/ConfigReadResponse',
  'v2/HooksListResponse',
  'v2/ThreadStartResponse',
  'v2/ThreadResumeResponse',
  'v2/TurnStartResponse',
  'v2/TurnStartedNotification',
  'v2/TurnCompletedNotification',
  'v2/ThreadTokenUsageUpdatedNotification',
  'v2/ItemCompletedNotification',
  'v2/ThreadTurnsListResponse',
  'v2/ItemStartedNotification',
  'v2/AgentMessageDeltaNotification',
  'v2/ReasoningSummaryTextDeltaNotification',
  'v2/CommandExecutionOutputDeltaNotification',
  'v2/TurnPlanUpdatedNotification',
  'v2/ReviewStartResponse',
  'v2/ThreadCompactStartResponse',
] as const;

/** The one JSON schema kept beside the samples: the test reads the item types from it. */
const ITEMS_SCHEMA = 'v2/ItemCompletedNotification';

const JsonSchemaFile = z.record(z.string(), z.unknown());

const run = promisify(execFile);

if (process.platform !== 'darwin') {
  console.error(
    `generate:codex runs only on a Mac: the pinned Codex ${CODEX_VERIFIED_ON} is the darwin-arm64 build.`,
  );
  process.exit(1);
}

const codex = await ensureAgent(AgentTool.Codex);
const work = mkdtempSync(join(tmpdir(), '10db-codex-generate-'));
try {
  const home = join(work, 'home');
  mkdirSync(home);
  // The generator never sees the builder's Codex home or PATH.
  const env = { PATH: '/usr/bin:/bin', HOME: work, CODEX_HOME: home };
  const generatedTs = join(work, 'ts');
  await run(codex, ['app-server', 'generate-ts', '--out', generatedTs], { cwd: work, env });
  await run(codex, ['app-server', 'generate-json-schema', '--out', join(work, 'schema')], {
    cwd: work,
    env,
  });

  // Every file is built before any is written, so a refusal leaves the folder as it was.
  const written = new Map<string, Buffer>();
  for (const type of RUNTIME_SCHEMAS) {
    const name = `${basename(type)}.json`;
    const schema = readFileSync(join(work, 'schema', `${type}.json`));
    if (type === ITEMS_SCHEMA) written.set(`schema/${name}`, schema);
    // Codex's own output, read as JSON; sampleInstances parses each node it walks.
    const document = JsonSchemaFile.parse(JSON.parse(schema.toString('utf8')));
    const samples = sampleInstances(document);
    const allowed = z.fromJSONSchema(document);
    for (const sample of samples)
      if (!allowed.safeParse(sample).success)
        throw new Error(
          `a sample of ${type} is not one its schema allows: ${JSON.stringify(sample)}`,
        );
    written.set(`${FIXTURES_DIR}/${name}.gz`, encodeFixtures(samples));
  }
  checkGeneratedSizes(written);

  const kept = importClosure(
    (path) => readFileSync(join(generatedTs, path), 'utf8'),
    CODEX_SEED_TYPES.map((type) => `${type}.ts`),
  );
  for (const path of kept) written.set(`ts/${path}`, readFileSync(join(generatedTs, path)));

  // The folder holds only what is written here, so a stray file (a Finder .DS_Store) is never
  // stamped, and the STAMP hashes exactly these files.
  rmSync(GENERATED_DIR, { recursive: true, force: true });
  for (const [path, bytes] of written) {
    const target = join(GENERATED_DIR, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  writeFileSync(
    join(GENERATED_DIR, STAMP_FILE),
    formatStamp({ version: CODEX_VERIFIED_ON, sha256: hashTree(written) }),
  );
  console.log(
    `Wrote ${String(written.size)} generated files from Codex ${CODEX_VERIFIED_ON} to ${GENERATED_DIR}.`,
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
