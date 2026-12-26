/** What the command tests share: the command line run against a fake app, and a row of its task list. */
import { z } from 'zod';
import { httpExchange, jsonApi, runCommand, type CommandDeps } from './index';

const BASE = 'http://127.0.0.1:1';

/** Text an answer carries that no command may print. */
export const PRIVATE = 'PRIVATE-xyz';

/**
 * Runs `argv` against an app that answers each path with `answer`; what it asked and printed, or its refusal.
 * `input` is what standard input holds.
 */
export async function runAgainst(
  argv: readonly string[],
  answer: (path: string, init: RequestInit) => Response,
  input: unknown = null,
) {
  const asked: string[] = [];
  const lines: string[] = [];
  // The network is the boundary: a fake fetch stands in for the app.
  const exchange = httpExchange({ base: BASE, token: 't' }, null, (url, init = {}) => {
    const path = z.string().parse(url).slice(BASE.length);
    asked.push(`${init.method ?? ''} ${path}`);
    return Promise.resolve(answer(path, init));
  });
  const deps: CommandDeps = {
    exchange,
    api: jsonApi(exchange),
    readInput: () => JSON.stringify(input),
    writeNew: () => undefined,
    out: (line) => lines.push(line),
    cwd: '/',
    git: () => null,
    readFile: () => '',
    realpath: (path) => path,
    fileSize: () => 0,
  };
  try {
    await runCommand(argv, deps);
    return { asked, out: lines.join('\n') };
  } catch (e) {
    return { asked, out: lines.join('\n'), error: e instanceof Error ? e.message : String(e) };
  }
}

/** A project as `GET /projects` lists it, with nothing of its own set. */
export function projectRow(id: string, name: string, more: Record<string, unknown> = {}) {
  return {
    id,
    name,
    repoPath: '/repo',
    areas: [],
    defaultRigor: null,
    flakeQuarantineAfter: null,
    gateCommand: null,
    changedCheckCommand: null,
    precheckCommand: null,
    delivery: 'pull_request',
    baseBranch: 'main',
    landing: 'merge',
    landingBranch: null,
    prTitlePrefix: null,
    accountId: null,
    fallbackAccountId: null,
    maxLanes: null,
    workspaceMode: 'worktree',
    sandboxLoopback: null,
    sandboxDocker: null,
    hazards: [],
    ...more,
  };
}

/** A row of the task list for an open task, with private text in the fields no view prints. */
export function listRow(id: string, title: string, more: Record<string, unknown>) {
  return {
    id,
    title,
    why: PRIVATE,
    boardOrder: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    criteriaCount: 1,
    status: 'open',
    boardStatus: 'ready',
    areas: [PRIVATE],
    rigor: null,
    effectiveRigor: 'standard',
    kinds: [],
    landing: { kind: 'base' },
    workspaceMode: 'shared',
    placementReason: PRIVATE,
    boardColumnId: null,
    ...more,
  };
}
