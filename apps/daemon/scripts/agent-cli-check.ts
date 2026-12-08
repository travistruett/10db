/**
 * The steps of `.github/workflows/agent-cli-check.yml`, which tries npm's newest Claude Code and Codex on
 * 10db's live tests before the daemon adopts them (`src/environment/agent-checks.ts`).
 *
 *   tsx scripts/agent-cli-check.ts latest <tool>
 *     prints npm's newest release of the tool, read from the document the daemon polls.
 *   tsx scripts/agent-cli-check.ts report <tool> <version> <vitest-json> <entry-out>
 *     reads the live test's JSON report, writes the release's verdict to <entry-out>, names each failed
 *     test as an error annotation and in the job summary, and exits non-zero unless every test passed.
 *     A run that reported nothing, or ran no test, writes no verdict: it says nothing about the release.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { z } from 'zod';
import {
  AGENT_PINS,
  AgentTool,
  fetchLatestVersion,
  MAX_FAILED_NAMES,
  type AgentCheckVerdict,
} from '../src/environment';

class AgentCliCheckError extends Error {
  override readonly name = 'AgentCliCheckError';
}

const DAEMON_ROOT = resolve(import.meta.dirname, '..');
/** A failure message is cut to its first line and this many characters in an annotation. */
const MESSAGE_CHARS = 300;

const Tool = z.enum(AgentTool);
const Version = z.string().regex(/^\d+\.\d+\.\d+$/);

const ActionsEnv = z.object({
  GITHUB_SERVER_URL: z.url().default('https://github.com'),
  GITHUB_REPOSITORY: z.string().min(1).default('travistruett/10db'),
  GITHUB_RUN_ID: z.string().min(1).default('0'),
  GITHUB_STEP_SUMMARY: z.string().min(1).optional(),
});

// Vitest's JSON reporter, as much of it as a verdict needs.
const VitestReport = z.object({
  numTotalTests: z.number(),
  numPassedTests: z.number(),
  testResults: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      message: z.string(),
      assertionResults: z.array(
        z.object({
          fullName: z.string(),
          status: z.string(),
          failureMessages: z.array(z.string()),
        }),
      ),
    }),
  ),
});

interface Failure {
  readonly name: string;
  readonly message: string;
}

const firstLine = (text: string): string => (text.split('\n')[0] ?? '').slice(0, MESSAGE_CHARS);

/** Each failed test, and each file that failed outside a test (a hook or an import), by name. */
function failuresOf(report: z.infer<typeof VitestReport>): Failure[] {
  return report.testResults.flatMap((file) => {
    const where = relative(DAEMON_ROOT, file.name);
    const failed = file.assertionResults
      .filter((test) => test.status === 'failed')
      .map((test) => ({
        name: `${where} > ${test.fullName}`,
        message: firstLine(test.failureMessages[0] ?? ''),
      }));
    if (failed.length > 0 || file.status !== 'failed') return failed;
    return [{ name: where, message: firstLine(file.message) }];
  });
}

/** A value inside a workflow command: GitHub's escapes for `%`, CR and LF. */
const escapeData = (text: string): string =>
  text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

/** A cell of the summary's Markdown table. */
const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

function summarize(
  summaryFile: string | undefined,
  row: { tool: string; version: string; result: string; failed: string; run: string },
): void {
  const lines = [
    '| Tool | Release | Result | Failed tests | Run |',
    '| --- | --- | --- | --- | --- |',
    `| ${cell(row.tool)} | ${cell(row.version)} | ${cell(row.result)} | ${cell(row.failed)} | [run](${row.run}) |`,
    '',
  ];
  if (summaryFile !== undefined) appendFileSync(summaryFile, `${lines.join('\n')}\n`);
  else console.log(lines.join('\n'));
}

function report(args: readonly string[]): number {
  const [toolArg, versionArg, reportFile, entryFile] = args;
  if (reportFile === undefined || entryFile === undefined)
    throw new AgentCliCheckError('usage: report <tool> <version> <vitest-json> <entry-out>');
  const tool = Tool.parse(toolArg);
  const version = Version.parse(versionArg);
  const env = ActionsEnv.parse(process.env);
  const run = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
  const label = AGENT_PINS[tool].label;
  const noVerdict = (why: string): number => {
    console.log(`::error title=${label} ${version} was not tried::${escapeData(why)}`);
    summarize(env.GITHUB_STEP_SUMMARY, {
      tool: label,
      version,
      result: 'not tried',
      failed: why,
      run,
    });
    return 1;
  };
  if (!existsSync(reportFile))
    return noVerdict('the live test wrote no report; see the job log. No verdict is published.');
  const parsed = VitestReport.safeParse(JSON.parse(readFileSync(reportFile, 'utf8')));
  if (!parsed.success)
    return noVerdict('the live test report could not be read. No verdict is published.');
  const failures = failuresOf(parsed.data);
  if (failures.length === 0 && parsed.data.numPassedTests === 0)
    return noVerdict('no live test ran (were they skipped?). No verdict is published.');
  const verdict: AgentCheckVerdict = {
    ok: failures.length === 0,
    failed: failures.slice(0, MAX_FAILED_NAMES).map((failure) => failure.name),
    run,
    at: new Date().toISOString(),
  };
  // What the publish job merges into the feed: this release's verdict.
  writeFileSync(entryFile, `${JSON.stringify({ tool, version, verdict })}\n`);
  for (const failure of failures)
    console.log(
      `::error title=${escapeData(`${label} ${version}: ${failure.name}`)}::${escapeData(failure.message || 'failed')}`,
    );
  summarize(env.GITHUB_STEP_SUMMARY, {
    tool: label,
    version,
    result: verdict.ok
      ? `passed (${String(parsed.data.numPassedTests)} tests)`
      : `failed (${String(failures.length)} of ${String(parsed.data.numTotalTests)})`,
    failed: verdict.ok ? '' : failures.map((failure) => failure.name).join('<br>'),
    run,
  });
  return verdict.ok ? 0 : 1;
}

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'latest') {
    const tool = Tool.parse(args[0]);
    console.log(await fetchLatestVersion(AGENT_PINS[tool].latestUrl));
    return 0;
  }
  if (command === 'report') return report(args);
  throw new AgentCliCheckError('usage: agent-cli-check.ts latest <tool> | report …');
}

process.exitCode = await main();
