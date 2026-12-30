import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileAccessJudge } from '../sandbox';
import {
  judgeShapeCall,
  RESEARCH_QUERY_LIMIT,
  RESEARCH_QUESTION_LIMIT,
  RESEARCH_URL_LIMIT,
  type ShapeAccess,
  type ShapeCall,
} from './confinement';

// Shape spec §5.2: read-only comes from the tool lists and the hook. Every row here is a call a
// Shape session (or one of its reviewers) must not make.

let root: string;
let access: ShapeAccess;
let dataDir: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), '10db-shape-confine-')));
  const home = join(root, 'home');
  const checkout = join(root, 'checkout');
  const outside = join(root, 'outside');
  dataDir = join(checkout, 'data');
  for (const dir of [
    join(home, '.ssh'),
    checkout,
    join(checkout, 'src'),
    dataDir,
    outside,
    join(root, 'shapes', 'shp_own', 'files'),
    join(root, 'shapes', 'shp_other', 'files'),
    join(root, 'tmp'),
    // A registered folder that holds 10db's sandbox files and a ChatGPT lane's temp dir.
    join(checkout, 'home', '.10db', 'run'),
    join(checkout, 'home', '.10db', 'lanes', '10db-abcdef'),
  ])
    mkdirSync(dir, { recursive: true });
  writeFileSync(join(checkout, 'home', '.10db', 'run', '10db-mcp-0123456789ab.sh'), "TOKEN='x'");
  writeFileSync(join(checkout, 'home', '.10db', 'lanes', '10db-abcdef', 'notes.txt'), 'notes');
  writeFileSync(join(home, '.ssh', 'id_ed25519'), 'secret');
  writeFileSync(join(checkout, 'src', 'a.ts'), 'a');
  writeFileSync(join(dataDir, 'db.sqlite'), 'db');
  writeFileSync(join(outside, 'notes.txt'), 'outside');
  writeFileSync(join(root, 'shapes', 'shp_own', 'files', 'brief.md'), 'brief');
  writeFileSync(join(root, 'shapes', 'shp_other', 'files', 'brief.md'), 'another conversation’s');
  symlinkSync(outside, join(checkout, 'link-out'));
  symlinkSync(join(outside, 'notes.txt'), join(checkout, 'notes-link'));
  access = {
    checkout,
    home,
    protectedReads: [dataDir, join(home, '.ssh')],
    filesDir: join(root, 'shapes', 'shp_own', 'files'),
    sandboxRoots: [
      join(root, 'tmp'),
      join(checkout, 'home', '.10db', 'lanes'),
      join(checkout, 'home', '.10db', 'run'),
    ],
  };
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const call = (toolName: string, toolInput: unknown, extra: Partial<ShapeCall> = {}): ShapeCall => ({
  toolName,
  toolInput,
  ...extra,
});
const path = (rel: string): string => join(root, rel);

/** `access` with the read-only sandbox's commands. */
const inSandbox = (access: ShapeAccess): ShapeAccess => ({
  ...access,
  commands: {
    protectedPaths: [{ path: dataDir, refusal: `${dataDir} is 10db's data.` }],
    fileAccess: fileAccessJudge({
      checkout: access.checkout,
      home: access.home,
      protectedReads: access.protectedReads,
      readList: [],
      systemDocRoots: [],
      configDir: join(root, 'tmp', 'no-claude-config'),
      providerSessionId: null,
      sandboxTemp: { roots: access.sandboxRoots, own: join(root, 'tmp', '10db-ownabc') },
    }),
  },
});

const REFUSED: readonly (readonly [string, () => ShapeCall])[] = [
  [
    'an Edit',
    () => call('Edit', { file_path: path('checkout/src/a.ts'), old_string: 'a', new_string: 'b' }),
  ],
  ['a Write', () => call('Write', { file_path: path('checkout/new.ts'), content: 'x' })],
  ['a NotebookEdit', () => call('NotebookEdit', { notebook_path: path('checkout/n.ipynb') })],
  ['a Bash call', () => call('Bash', { command: 'ls' })],
  ['a Monitor call', () => call('Monitor', { command: 'tail -f x' })],
  ['a WebFetch', () => call('WebFetch', { url: 'https://example.com' })],
  ['a WebSearch', () => call('WebSearch', { query: 'x' })],
  ['a Read of ~/.ssh/id_ed25519', () => call('Read', { file_path: path('home/.ssh/id_ed25519') })],
  [
    'a Read of the 10db data directory',
    () => call('Read', { file_path: join(dataDir, 'db.sqlite') }),
  ],
  [
    "a Read of an MCP server's sealed env file, in a files root inside the checkout",
    () => call('Read', { file_path: path('checkout/home/.10db/run/10db-mcp-0123456789ab.sh') }),
  ],
  [
    "a Read in a ChatGPT lane's temp dir, in a lanes root inside the checkout",
    () => call('Read', { file_path: path('checkout/home/.10db/lanes/10db-abcdef/notes.txt') }),
  ],
  ['a Read outside the checkout', () => call('Read', { file_path: path('outside/notes.txt') })],
  // A lane reads the system's documentation without a card; that allowance stops at lanes.
  ['a Read of a manual page', () => call('Read', { file_path: '/usr/share/man/man1/ps.1' })],
  ['a Grep of the system docs', () => call('Grep', { pattern: 'x', path: '/usr/share/doc' })],
  ['a Glob of the manual pages', () => call('Glob', { pattern: '*', path: '/usr/share/man' })],
  [
    'a reviewer’s Read of a manual page',
    () =>
      call(
        'Read',
        { file_path: '/usr/share/man/man1/ps.1' },
        { agentId: 'a', agentType: 'tendb-scope' },
      ),
  ],
  [
    'a Read through a directory link out',
    () => call('Read', { file_path: path('checkout/link-out/notes.txt') }),
  ],
  [
    'a Read through a file link out',
    () => call('Read', { file_path: path('checkout/notes-link') }),
  ],
  [
    'a Read of another conversation’s dropped file',
    () => call('Read', { file_path: path('shapes/shp_other/files/brief.md') }),
  ],
  [
    'a Glob of the directory holding every conversation’s files',
    () => call('Glob', { pattern: '**/*', path: path('shapes') }),
  ],
  ['a Read by ~ that names the home', () => call('Read', { file_path: '~/.ssh/id_ed25519' })],
  [
    'a Read that climbs out with ..',
    () => call('Read', { file_path: path('checkout/../outside/notes.txt') }),
  ],
  [
    'a Grep of a directory holding a protected path',
    () => call('Grep', { pattern: 'x', path: path('checkout') }),
  ],
  ['a Grep with no path (the checkout, which holds one)', () => call('Grep', { pattern: 'x' })],
  [
    'a Grep through a link out',
    () => call('Grep', { pattern: 'x', path: path('checkout/link-out') }),
  ],
  [
    'a Glob that climbs out',
    () => call('Glob', { pattern: '../../outside/*.txt', path: path('checkout/src') }),
  ],
  ['a Glob of the data directory', () => call('Glob', { pattern: '*', path: dataDir })],
  [
    'an Agent of Plan’s that does not exist',
    () => call('Agent', { subagent_type: 'tendb-unknown', prompt: 'x' }),
  ],
  // isolation makes a worktree (a write) or runs the agent where this hook never sees its calls.
  ...(['worktree', 'remote'] as const).flatMap((isolation) => [
    ...['tendb-scope', 'tendb-engineering', 'tendb-rehearsal', 'general-purpose'].map(
      (type) =>
        [
          `an Agent for ${type} with isolation ${isolation}`,
          () => call('Agent', { subagent_type: type, prompt: 'x', isolation }),
        ] as const,
    ),
    [
      `an Agent for the researcher with isolation ${isolation}`,
      () => call('Agent', { subagent_type: 'tendb-researcher', prompt: 'a question', isolation }),
    ] as const,
  ]),
  [
    'an Agent for a reviewer with an unknown isolation',
    () => call('Agent', { subagent_type: 'tendb-scope', prompt: 'x', isolation: 'sandbox' }),
  ],
  ['a lane tool, commit', () => call('mcp__10db__commit', { paths: ['a'] })],
  ['a lane tool, request_claim', () => call('mcp__10db__request_claim', { name: 'api' })],
  ['another server’s tool', () => call('mcp__elsewhere__tool', {})],
  ['a tool nobody has heard of', () => call('Frobnicate', {})],
  ['report_finding from the main session', () => call('mcp__10db__report_finding', {})],
  [
    'report_finding from a subagent that is not a reviewer',
    () =>
      call('mcp__10db__report_finding', {}, { agentId: 'agent-1', agentType: 'general-purpose' }),
  ],
  [
    'report_finding from a subagent of no type',
    () => call('mcp__10db__report_finding', {}, { agentId: 'agent-1' }),
  ],
  [
    'propose_plan from a reviewer',
    () => call('mcp__10db__propose_plan', {}, { agentId: 'agent-1', agentType: 'tendb-scope' }),
  ],
  [
    'note_heard from a reviewer',
    () => call('mcp__10db__note_heard', {}, { agentId: 'agent-1', agentType: 'tendb-rehearsal' }),
  ],
  [
    'a Bash call from a reviewer',
    () => call('Bash', { command: 'ls' }, { agentId: 'agent-1', agentType: 'tendb-scope' }),
  ],
  [
    'a reviewer’s Read outside the checkout',
    () =>
      call(
        'Read',
        { file_path: path('outside/notes.txt') },
        { agentId: 'a', agentType: 'tendb-scope' },
      ),
  ],
  // Research (§5.2): only the researcher touches the network, and it reads nothing.
  ...(['tendb-scope', 'tendb-engineering', 'tendb-rehearsal', 'general-purpose'] as const).flatMap(
    (agentType) => [
      [
        `a WebSearch from the ${agentType} agent`,
        () => call('WebSearch', { query: 'x' }, { agentId: 'a', agentType }),
      ] as const,
      [
        `a WebFetch from the ${agentType} agent`,
        () => call('WebFetch', { url: 'https://example.com/' }, { agentId: 'a', agentType }),
      ] as const,
    ],
  ),
  [
    'a Skill from the web researcher',
    () => call('Skill', { skill: 'yours:s' }, { agentId: 'a', agentType: 'tendb-researcher' }),
  ],
  [
    'a WebSearch from a subagent of no type',
    () => call('WebSearch', { query: 'x' }, { agentId: 'a' }),
  ],
  ...(
    [
      ['a Read of a checkout file', 'Read', () => ({ file_path: path('checkout/src/a.ts') })],
      ['a Read of a dropped file', 'Read', () => ({ file_path: path('files/brief.md') })],
      [
        'a Grep of a checkout directory',
        'Grep',
        () => ({ pattern: 'a', path: path('checkout/src') }),
      ],
      ['a Grep of the files directory', 'Grep', () => ({ pattern: 'a', path: path('files') })],
      [
        'a Glob of a checkout directory',
        'Glob',
        () => ({ pattern: '**/*.ts', path: path('checkout/src') }),
      ],
      ['a Glob of the files directory', 'Glob', () => ({ pattern: '*', path: path('files') })],
    ] as const
  ).map(
    ([name, tool, input]) =>
      [
        `${name} from the researcher`,
        () => call(tool, input(), { agentId: 'a', agentType: 'tendb-researcher' }),
      ] as const,
  ),
  [
    'a Bash call from the researcher',
    () => call('Bash', { command: 'curl x' }, { agentId: 'a', agentType: 'tendb-researcher' }),
  ],
  [
    'an Agent launched by the researcher',
    () =>
      call(
        'Agent',
        { subagent_type: 'tendb-researcher', prompt: 'x' },
        { agentId: 'a', agentType: 'tendb-researcher' },
      ),
  ],
  [
    'report_finding from the researcher',
    () => call('mcp__10db__report_finding', {}, { agentId: 'a', agentType: 'tendb-researcher' }),
  ],
  [
    'propose_plan from the researcher',
    () => call('mcp__10db__propose_plan', {}, { agentId: 'a', agentType: 'tendb-researcher' }),
  ],
  [
    'see_screen from the researcher',
    () =>
      call(
        'mcp__10db__see_screen',
        { screen: 'board' },
        { agentId: 'a', agentType: 'tendb-researcher' },
      ),
  ],
  [
    'see_screen from a reviewer',
    () =>
      call(
        'mcp__10db__see_screen',
        { screen: 'board' },
        { agentId: 'a', agentType: 'tendb-rehearsal' },
      ),
  ],
  [
    'a browser tool of any kind',
    () => call('mcp__playwright__browser_navigate', { url: 'http://127.0.0.1:1420' }),
  ],
  ['a click or a key into a screen', () => call('mcp__10db__click', { selector: 'button' })],
  [
    'find_records from the researcher',
    () =>
      call(
        'mcp__10db__find_records',
        { query: 'x' },
        { agentId: 'a', agentType: 'tendb-researcher' },
      ),
  ],
  [
    'an Agent for the researcher with a question over the limit',
    () =>
      call('Agent', {
        subagent_type: 'tendb-researcher',
        prompt: 'x'.repeat(RESEARCH_QUESTION_LIMIT + 1),
      }),
  ],
  [
    'an Agent for the researcher with no question',
    () => call('Agent', { subagent_type: 'tendb-researcher' }),
  ],
  ...(
    [
      ['a page over http', 'http://example.com/'],
      ['a file URL', 'file:///etc/passwd'],
      ['a URL with a login', 'https://user:pw@example.com/'],
      ['a URL that is not one', 'not a url'],
      ['localhost', 'https://localhost/'],
      ['a name under localhost', 'https://app.localhost/'],
      ['a loopback address', 'https://127.0.0.1/'],
      ['a loopback address in decimal', 'https://2130706433/'],
      ['a private address', 'https://192.168.1.1/'],
      ['an IPv6 address', 'https://[::1]/'],
      ['a name with one label', 'https://intranet/'],
      ['a .local host', 'https://printer.local/'],
      ['a .internal host', 'https://metadata.google.internal/'],
      ['a port other than 443', 'https://example.com:8443/'],
      ['a URL over the limit', `https://example.com/${'a'.repeat(RESEARCH_URL_LIMIT)}`],
    ] as const
  ).map(
    ([name, url]) =>
      [
        `the researcher’s WebFetch of ${name}`,
        () => call('WebFetch', { url }, { agentId: 'a', agentType: 'tendb-researcher' }),
      ] as const,
  ),
  [
    'the researcher’s WebFetch with no url',
    () => call('WebFetch', {}, { agentId: 'a', agentType: 'tendb-researcher' }),
  ],
  [
    'the researcher’s WebSearch with no query',
    () => call('WebSearch', { query: '  ' }, { agentId: 'a', agentType: 'tendb-researcher' }),
  ],
  [
    'the researcher’s WebSearch of a query over the limit',
    () =>
      call(
        'WebSearch',
        { query: 'x'.repeat(RESEARCH_QUERY_LIMIT + 1) },
        { agentId: 'a', agentType: 'tendb-researcher' },
      ),
  ],
];

const ALLOWED: readonly (readonly [string, () => ShapeCall])[] = [
  ['a Read of a checkout file', () => call('Read', { file_path: path('checkout/src/a.ts') })],
  ['a Read by a relative path', () => call('Read', { file_path: 'src/a.ts' })],
  [
    'a Grep of a checkout directory with nothing protected',
    () => call('Grep', { pattern: 'a', path: path('checkout/src') }),
  ],
  [
    'a Glob inside the checkout',
    () => call('Glob', { pattern: '**/*.ts', path: path('checkout/src') }),
  ],
  [
    'a Read of this conversation’s dropped file',
    () => call('Read', { file_path: path('shapes/shp_own/files/brief.md') }),
  ],
  [
    'an Agent for a reviewer',
    () => call('Agent', { subagent_type: 'tendb-rehearsal', prompt: 'x' }),
  ],
  // The builder's agents (a plugin's, Claude Code's own) run confined as the code researcher is.
  [
    'an Agent of Claude Code’s own',
    () => call('Agent', { subagent_type: 'general-purpose', prompt: 'x' }),
  ],
  ['an Agent with no type', () => call('Agent', { prompt: 'x' })],
  [
    'a Skill from Claude Code’s own agent',
    () => call('Skill', { skill: 'yours:s' }, { agentId: 'a', agentType: 'general-purpose' }),
  ],
  ['a Skill in the session', () => call('Skill', { skill: 'yours:s' })],
  [
    'a Skill from a code researcher',
    () =>
      call('Skill', { skill: 'project:x' }, { agentId: 'a', agentType: 'tendb-code-researcher' }),
  ],
  [
    'a Skill from a reviewer',
    () => call('Skill', { skill: 'yours:s' }, { agentId: 'a', agentType: 'tendb-engineering' }),
  ],
  ['note_heard', () => call('mcp__10db__note_heard', { items: [] })],
  ['propose_plan', () => call('mcp__10db__propose_plan', {})],
  ['similar_tasks', () => call('mcp__10db__similar_tasks', { query: 'x' })],
  ['find_records', () => call('mcp__10db__find_records', { query: 'x' })],
  ['see_screen', () => call('mcp__10db__see_screen', { screen: 'board' })],
  [
    'a reviewer’s Read inside the checkout',
    () =>
      call(
        'Read',
        { file_path: path('checkout/src/a.ts') },
        { agentId: 'a', agentType: 'tendb-scope' },
      ),
  ],
  [
    'an Agent for the researcher',
    () =>
      call('Agent', {
        subagent_type: 'tendb-researcher',
        prompt: 'How does Vega-Lite handle ties?',
      }),
  ],
  [
    'the researcher’s WebSearch',
    () =>
      call(
        'WebSearch',
        { query: 'vega-lite stack ties', allowed_domains: ['vega.github.io'] },
        { agentId: 'a', agentType: 'tendb-researcher' },
      ),
  ],
  [
    'the researcher’s WebFetch of a public page',
    () =>
      call(
        'WebFetch',
        { url: 'https://vega.github.io/vega-lite/docs/stack.html', prompt: 'ties' },
        { agentId: 'a', agentType: 'tendb-researcher' },
      ),
  ],
  [
    'the researcher’s WebFetch with the port 443 named',
    () =>
      call(
        'WebFetch',
        { url: 'https://example.com:443/a?b=c#d' },
        { agentId: 'a', agentType: 'tendb-researcher' },
      ),
  ],
];

describe('judgeShapeCall', () => {
  it.each(REFUSED)('refuses %s', (_name, make) => {
    const verdict = judgeShapeCall(make(), access);
    expect(verdict.decision).toBe('deny');
  });

  it.each(ALLOWED)('allows %s', (_name, make) => {
    const made = make();
    const verdict = judgeShapeCall(made, access);
    // An agent is launched in the foreground, so it ends within the turn that launched it.
    expect(verdict).toEqual(
      made.toolName === 'Agent'
        ? {
            decision: 'allow',
            updatedInput: Object.assign({}, made.toolInput, { run_in_background: false }),
          }
        : { decision: 'allow' },
    );
  });

  it.each(['tendb-scope', 'tendb-engineering', 'tendb-rehearsal', 'tendb-design'])(
    'lets a %s reviewer report a finding, with the reviewer set from its type over what it wrote',
    (reviewer) => {
      const verdict = judgeShapeCall(
        call(
          'mcp__10db__report_finding',
          { effortKey: 'density', reviewer: 'scope', finding: { kind: 'none' } },
          { agentId: 'agent-1', agentType: reviewer },
        ),
        access,
      );
      expect(verdict).toEqual({
        decision: 'allow',
        updatedInput: {
          effortKey: 'density',
          reviewer: reviewer.replace('tendb-', ''),
          finding: { kind: 'none' },
        },
      });
    },
  );

  it('a Plan session reads a setup read and nothing beside it', () => {
    const claude = join(access.home, '.claude');
    mkdirSync(join(claude, 'skills', 's'), { recursive: true });
    writeFileSync(join(claude, 'skills', 's', 'SKILL.md'), 'skill');
    writeFileSync(join(claude, 'settings.json'), '{}');
    const withSetup: ShapeAccess = {
      ...access,
      protectedReads: [...access.protectedReads, claude],
      setupReads: [join(claude, 'skills')],
    };
    const read = (file: string) =>
      judgeShapeCall(call('Read', { file_path: file }), withSetup).decision;
    expect(read(join(claude, 'skills', 's', 'SKILL.md'))).toBe('allow');
    expect(read(join(claude, 'settings.json'))).toBe('deny');
    expect(
      judgeShapeCall(call('Grep', { pattern: 'x', path: join(claude, 'skills') }), withSetup)
        .decision,
    ).toBe('allow');
  });

  it('says why the main session may not search or fetch, in words the conversation can show', () => {
    const verdict = judgeShapeCall(call('WebSearch', { query: 'x' }), access);
    expect(verdict).toMatchObject({ decision: 'deny' });
    expect('reason' in verdict && verdict.reason).toMatch(/researcher/i);
  });

  it('says why the researcher may not read, naming that it holds no project files', () => {
    const verdict = judgeShapeCall(
      call(
        'Read',
        { file_path: path('checkout/src/a.ts') },
        { agentId: 'a', agentType: 'tendb-researcher' },
      ),
      access,
    );
    expect(verdict).toMatchObject({ decision: 'deny' });
    expect('reason' in verdict && verdict.reason).toMatch(/researcher/i);
  });

  it('says why in words the conversation can show', () => {
    const verdict = judgeShapeCall(call('Edit', { file_path: path('checkout/src/a.ts') }), access);
    expect(verdict).toMatchObject({ decision: 'deny' });
    expect('reason' in verdict && verdict.reason).toMatch(/read-only/i);
  });
});

// Shape spec §5.2: in its read-only sandbox a session runs read-only commands without asking and asks
// about any other, through the lanes' broker; the code researchers it fans out do the same. Its
// MCP servers' tools are the conversation's own: a bare allow on a judge, a card without one.
describe('judgeShapeCall in the read-only sandbox', () => {
  let sandboxed: ShapeAccess;
  beforeEach(() => {
    sandboxed = inSandbox(access);
  });

  const researcher = { agentId: 'agent-1', agentType: 'tendb-code-researcher' };
  const bash = (command: string, extra: Partial<ShapeCall> = {}, more: object = {}): ShapeCall =>
    call('Bash', { command, ...more }, extra);

  const READS: readonly (readonly [string, () => ShapeCall])[] = [
    ['git log', () => bash('git log --oneline -5')],
    ['git blame of a file', () => bash('git blame src/a.ts')],
    ['rg over the checkout', () => bash('rg -n TODO src')],
    ['ls of a directory', () => bash('ls src')],
    ['a read-only pipeline', () => bash('git log --oneline | head -3')],
    ['git log from a code researcher', () => bash('git log -3', researcher)],
    ['wc from a code researcher', () => bash('wc -l src/a.ts', researcher)],
  ];

  const ASKED: readonly (readonly [string, () => ShapeCall])[] = [
    ['a test run', () => bash('pnpm test')],
    ['a script', () => bash('node scripts/report.mjs')],
    ['a request', () => bash('curl https://example.com')],
    ['a read under the home by ~', () => bash('ls ~/.ssh')],
    ['a cd, after which a relative path means somewhere else', () => bash('cd src && ls')],
    ['a build from a code researcher', () => bash('make check', researcher)],
    [
      'a tool of a project MCP server',
      () => call('mcp__aws-billing__cost-explorer', { operation: 'getCostAndUsage' }),
    ],
    [
      "a tool of one of the builder's own MCP servers",
      () => call('mcp__plugin_github_gh__create_issue', { title: 'x' }),
    ],
    ['a read-only command chained to one that is not', () => bash('git status && pnpm install')],
    // Under srt a project server never reaches loopback, so 10db's own window is out of its reach.
    [
      'a browser tool of a project server',
      () => call('mcp__playwright__browser_navigate', { url: 'https://example.com' }),
    ],
  ];

  const REFUSED_HERE: readonly (readonly [string, () => ShapeCall])[] = [
    ['a push', () => bash('git push origin HEAD')],
    ['a command outside the sandbox', () => bash('ls', {}, { dangerouslyDisableSandbox: true })],
    ['a command in the background', () => bash('git log', {}, { run_in_background: true })],
    ['a job put in the background with &', () => bash('pnpm dev &')],
    ['a job in the background inside a subshell', () => bash('(sleep 100 &) && ls')],
    ['a job in the background inside a substitution', () => bash('echo $(sleep 100 &)')],
    ['a job handed to nohup', () => bash('nohup node server.js')],
    ['a job handed to setsid', () => bash('setsid node server.js')],
    ['a job disowned', () => bash('node server.js & disown')],
    ['a command that brings its own hosts', () => bash('ls', {}, { allowed_domains: ['x.io'] })],
    [
      'Bash from the web researcher',
      () => bash('ls', { agentId: 'a', agentType: 'tendb-researcher' }),
    ],
    ['Bash from a scope reviewer', () => bash('ls', { agentId: 'a', agentType: 'tendb-scope' })],
    ['Bash from a rehearsal', () => bash('ls', { agentId: 'a', agentType: 'tendb-rehearsal' })],
    [
      'a project MCP tool from a code researcher',
      () => call('mcp__aws-billing__cost-explorer', {}, researcher),
    ],
    [
      'a project MCP tool from a reviewer',
      () => call('mcp__aws-billing__cost-explorer', {}, { agentId: 'a', agentType: 'tendb-scope' }),
    ],
    [
      "one of the builder's own MCP tools from a code researcher",
      () => call('mcp__mine__ping', {}, researcher),
    ],
    ['an MCP resource read', () => call('ReadMcpResourceTool', { server: 'aws-billing' })],
    [
      'a WebFetch from a code researcher',
      () => call('WebFetch', { url: 'https://a.io' }, researcher),
    ],
    ['a WebSearch from a code researcher', () => call('WebSearch', { query: 'x' }, researcher)],
    ['propose_plan from a code researcher', () => call('mcp__10db__propose_plan', {}, researcher)],
    [
      'report_finding from a code researcher',
      () => call('mcp__10db__report_finding', {}, researcher),
    ],
    [
      'an Agent from a code researcher',
      () => call('Agent', { subagent_type: 'tendb-code-researcher', prompt: 'x' }, researcher),
    ],
    [
      'a code researcher on a model 10db does not know',
      () => call('Agent', { subagent_type: 'tendb-code-researcher', prompt: 'x', model: 'gpt-9' }),
    ],
    [
      'a code researcher in a worktree',
      () =>
        call('Agent', {
          subagent_type: 'tendb-code-researcher',
          prompt: 'x',
          isolation: 'worktree',
        }),
    ],
    [
      'a Read outside the checkout from a code researcher',
      () => call('Read', { file_path: path('outside/notes.txt') }, researcher),
    ],
    [
      'a Read of the data directory from a code researcher',
      () => call('Read', { file_path: join(dataDir, 'db.sqlite') }, researcher),
    ],
  ];

  const LAUNCHED: readonly (readonly [string, () => ShapeCall])[] = [
    [
      'a code researcher on the session’s model',
      () =>
        call('Agent', { subagent_type: 'tendb-code-researcher', prompt: 'Map the billing code' }),
    ],
    ...(['opus', 'fable', 'sonnet', 'haiku'] as const).map(
      (model) =>
        [
          `a code researcher on ${model}`,
          () => call('Agent', { subagent_type: 'tendb-code-researcher', prompt: 'x', model }),
        ] as const,
    ),
    [
      'a Read of a checkout file from a code researcher',
      () => call('Read', { file_path: path('checkout/src/a.ts') }, researcher),
    ],
    [
      'a Grep of the source from a code researcher',
      () => call('Grep', { pattern: 'a', path: path('checkout/src') }, researcher),
    ],
  ];

  it.each(READS)('runs %s without asking', (_name, make) => {
    const verdict = judgeShapeCall(make(), sandboxed);
    expect(verdict.decision).toBe('allow');
    expect('settled' in verdict && typeof verdict.settled).toBe('string');
  });

  it.each(ASKED)('asks the builder about %s', (_name, make) => {
    expect(judgeShapeCall(make(), sandboxed).decision).toBe('ask');
  });

  it.each(REFUSED_HERE)('refuses %s', (_name, make) => {
    expect(judgeShapeCall(make(), sandboxed).decision).toBe('deny');
  });

  it.each(LAUNCHED)('allows %s', (_name, make) => {
    expect(judgeShapeCall(make(), sandboxed).decision).toBe('allow');
  });

  // A chat's session may ask the builder about one command outside the sandbox: after the guard every
  // command meets, and only for a command that runs in the foreground.
  const OUTSIDE: readonly (readonly [string, () => ShapeCall, 'ask' | 'deny'])[] = [
    ['a command that is not read-only', () => bash('pnpm test', {}, outside), 'ask'],
    ['a read-only command', () => bash('git log -3', {}, outside), 'ask'],
    ['a push', () => bash('git push origin HEAD', {}, outside), 'deny'],
    [
      'a flagged background run',
      () => bash('pnpm dev', {}, { ...outside, run_in_background: true }),
      'deny',
    ],
    ['a job put in the background with &', () => bash('pnpm dev &', {}, outside), 'deny'],
    ['a job handed to nohup', () => bash('nohup node server.js', {}, outside), 'deny'],
  ];
  const outside = { dangerouslyDisableSandbox: true };

  it.each(OUTSIDE)(
    'a command outside the sandbox, with the ask on: %s',
    (_name, make, decision) => {
      expect(judgeShapeCall(make(), { ...sandboxed, unsandboxed: 'ask' }).decision).toBe(decision);
    },
  );

  it('asks about a host the project does not list only inside the sandbox', () => {
    const chat: ShapeAccess = { ...sandboxed, unsandboxed: 'ask', hostListed: () => false };
    const hosts = { allowed_domains: ['x.io'] };
    expect(judgeShapeCall(bash('ls', {}, hosts), chat).decision).toBe('ask');
    expect(judgeShapeCall(bash('ls', {}, { ...outside, ...hosts }), chat).decision).toBe('deny');
  });

  it('launches an agent in the foreground whatever the call asks, so none runs past its turn', () => {
    const verdict = judgeShapeCall(
      call('Agent', {
        subagent_type: 'tendb-code-researcher',
        prompt: 'x',
        run_in_background: true,
      }),
      sandboxed,
    );
    expect(verdict).toEqual({
      decision: 'allow',
      updatedInput: {
        subagent_type: 'tendb-code-researcher',
        prompt: 'x',
        run_in_background: false,
      },
    });
  });

  // A builder's plugin agent is launched and confined as Plan's code researcher: it reads, runs judged
  // commands in the sandbox and uses skills, and reaches no MCP server, no Plan tool and no nested agent.
  const plugin = 'figma:design-check';
  const fromPlugin = { agentId: 'agent-2', agentType: plugin };
  it.each<readonly [string, () => ShapeCall, ShapeAccess['judge'], 'allow' | 'deny']>([
    ['a Skill', () => call('Skill', { skill: 'figma:figma-use' }, fromPlugin), undefined, 'allow'],
    [
      'a Read in the checkout',
      () => call('Read', { file_path: path('checkout/src/a.ts') }, fromPlugin),
      undefined,
      'allow',
    ],
    [
      'an Agent with isolation',
      () => call('Agent', { subagent_type: plugin, prompt: 'x', isolation: 'worktree' }),
      undefined,
      'deny',
    ],
    [
      'an Agent on a model not offered',
      () => call('Agent', { subagent_type: plugin, prompt: 'x', model: 'gpt-9' }),
      undefined,
      'deny',
    ],
    ['a project MCP tool', () => call('mcp__linear__x', {}, fromPlugin), undefined, 'deny'],
    ['report_finding', () => call('mcp__10db__report_finding', {}, fromPlugin), undefined, 'deny'],
    ['propose_plan', () => call('mcp__10db__propose_plan', {}, fromPlugin), undefined, 'deny'],
    [
      'a nested Agent',
      () => call('Agent', { subagent_type: plugin, prompt: 'x' }, fromPlugin),
      undefined,
      'deny',
    ],
    [
      'a WebSearch on a native judge',
      () => call('WebSearch', { query: 'x' }, fromPlugin),
      'native',
      'allow',
    ],
    [
      'a WebSearch on the rules',
      () => call('WebSearch', { query: 'x' }, fromPlugin),
      'rules',
      'deny',
    ],
  ])("a builder's plugin agent: %s", (_name, make, judge, decision) => {
    const where: ShapeAccess = judge === undefined ? sandboxed : { ...sandboxed, judge };
    expect(judgeShapeCall(make(), where).decision).toBe(decision);
  });

  it("launches a builder's plugin agent in the foreground, and its read-only command runs as a code researcher's", () => {
    expect(
      judgeShapeCall(
        call('Agent', { subagent_type: plugin, prompt: 'Check the design' }),
        sandboxed,
      ),
    ).toEqual({
      decision: 'allow',
      updatedInput: { subagent_type: plugin, prompt: 'Check the design', run_in_background: false },
    });
    expect(judgeShapeCall(bash('git log -3', fromPlugin), sandboxed)).toEqual(
      judgeShapeCall(bash('git log -3', researcher), sandboxed),
    );
    expect(judgeShapeCall(bash('git log -3', fromPlugin), sandboxed).decision).toBe('allow');
  });

  it.each([
    ['a model the account does not offer', 'opus', 'deny'],
    ['a model it offers', 'sonnet', 'allow'],
  ] as const)('runs an agent on %s: %s', (_name, model, decision) => {
    const limited: ShapeAccess = { ...sandboxed, agentModels: ['haiku', 'sonnet'] };
    expect(
      judgeShapeCall(
        call('Agent', { subagent_type: 'tendb-code-researcher', prompt: 'x', model }),
        limited,
      ).decision,
    ).toBe(decision);
  });

  it('refuses any model named on an agent when the account takes no alias, and says agents use the session’s', () => {
    const none: ShapeAccess = { ...sandboxed, agentModels: [] };
    const named = judgeShapeCall(
      call('Agent', { subagent_type: 'tendb-code-researcher', prompt: 'x', model: 'sonnet' }),
      none,
    );
    expect(named.decision).toBe('deny');
    expect(JSON.stringify(named)).toMatch(/session's model/);
    expect(JSON.stringify(named)).not.toMatch(/\(\)/);
    expect(
      judgeShapeCall(call('Agent', { subagent_type: 'tendb-code-researcher', prompt: 'x' }), none)
        .decision,
    ).toBe('allow');
  });

  it('still refuses with no card what it refused outside the sandbox, but for Bash and project MCP', () => {
    const projectTool = (name: string): boolean =>
      name.startsWith('mcp__') && !name.startsWith('mcp__10db__');
    for (const [name, make] of REFUSED) {
      const made = make();
      // The session's own: a project tool has no agent id here, and asks.
      if (made.toolName === 'Bash' || (projectTool(made.toolName) && made.agentId === undefined))
        continue;
      expect([name, judgeShapeCall(made, sandboxed).decision]).toEqual([name, 'deny']);
    }
  });

  it('says a refused background command runs in the foreground instead', () => {
    const verdict = judgeShapeCall(bash('git log', {}, { run_in_background: true }), sandboxed);
    expect('reason' in verdict && verdict.reason).toMatch(/foreground/i);
  });
});

// Trust line §8: where Plan's judge is native, its own session searches and fetches the web and its
// commands go to auto mode's classifier, not a card; on 10db's judge its commands go to that judge, in the
// foreground, and only the researcher touches the web. Plan still writes no code, and its reads keep their
// rules. On a rules judge every answer is today's.
describe('judgeShapeCall by the session’s judge', () => {
  let sandboxed: ShapeAccess;
  beforeEach(() => {
    sandboxed = { ...inSandbox(access), secretFiles: [join(access.checkout, '.env')] };
  });

  const RESEARCHER = { agentId: 'r1', agentType: 'tendb-researcher' } as const;
  // Columns: native, 10db's judge, rules. 10db's judge takes the calls auto mode would, but its session keeps
  // the rules' foreground-only commands and researcher-only web: no classifier stands behind them.
  const ROWS: readonly (readonly [string, () => ShapeCall, string, string, string])[] = [
    ['a search from the session', () => call('WebSearch', { query: 'x' }), 'allow', 'deny', 'deny'],
    [
      'a fetch from the session',
      () => call('WebFetch', { url: 'https://example.com/' }),
      'allow',
      'deny',
      'deny',
    ],
    [
      'a command that is not read-only',
      () => call('Bash', { command: 'pnpm test' }),
      'allow',
      'allow',
      'ask',
    ],
    [
      'a command run in the background',
      () => call('Bash', { command: 'pnpm dev', run_in_background: true }),
      'allow',
      'deny',
      'deny',
    ],
    [
      'a command sent to the background with &',
      () => call('Bash', { command: 'pnpm dev &' }),
      'allow',
      'deny',
      'deny',
    ],
    [
      'a command under nohup',
      () => call('Bash', { command: 'nohup pnpm dev' }),
      'allow',
      'deny',
      'deny',
    ],
    // What the classifier would not judge for 10db stays 10db's: the caps, and the page rules.
    [
      'a search query past the length cap',
      () => call('WebSearch', { query: 'q'.repeat(RESEARCH_QUERY_LIMIT + 1) }),
      'deny',
      'deny',
      'deny',
    ],
    [
      'a fetch of an http page',
      () => call('WebFetch', { url: 'http://example.com/' }),
      'deny',
      'deny',
      'deny',
    ],
    [
      'a fetch of the loopback host',
      () => call('WebFetch', { url: 'https://127.0.0.1:4317/mcp' }),
      'deny',
      'deny',
      'deny',
    ],
    [
      'a fetch of a public page by the researcher',
      () => call('WebFetch', { url: 'https://example.com/' }, RESEARCHER),
      'allow',
      'allow',
      'allow',
    ],
    [
      'a Write',
      () => call('Write', { file_path: path('checkout/src/b.ts'), content: 'b' }),
      'deny',
      'deny',
      'deny',
    ],
    [
      'a Read of the checkout’s .env',
      () => call('Read', { file_path: path('checkout/.env') }),
      'deny',
      'deny',
      'deny',
    ],
  ];

  it.each(ROWS)('on a native judge, answers %s', (_name, make, native) => {
    expect(judgeShapeCall(make(), { ...sandboxed, judge: 'native' }).decision).toBe(native);
  });

  it.each(ROWS)("on 10db's judge, answers %s", (_name, make, _native, tendb) => {
    expect(judgeShapeCall(make(), { ...sandboxed, judge: 'tendb' }).decision).toBe(tendb);
  });

  it.each(ROWS)('on a rules judge… answers %s as today', (_name, make, _native, _tendb, today) => {
    expect(judgeShapeCall(make(), { ...sandboxed, judge: 'rules' }).decision).toBe(today);
  });

  it("sends a builder's MCP tool to the session's judge: a bare allow on 10db's judge and auto mode, a card on rules", () => {
    const linear = call('mcp__claude_ai_Linear__list_teams', {});
    // Exactly this: a `settled` or a rewrite would skip the judge or the classifier.
    expect(judgeShapeCall(linear, { ...sandboxed, judge: 'tendb' })).toEqual({ decision: 'allow' });
    expect(judgeShapeCall(linear, { ...sandboxed, judge: 'native' })).toEqual({
      decision: 'allow',
    });
    expect(judgeShapeCall(linear, { ...sandboxed, judge: 'rules' }).decision).toBe('ask');
  });

  it('says Plan writes no code when it refuses an edit, on every judge', () => {
    for (const judge of ['native', 'rules', 'tendb'] as const) {
      const verdict = judgeShapeCall(call('Edit', { file_path: path('checkout/src/a.ts') }), {
        ...sandboxed,
        judge,
      });
      expect('reason' in verdict && verdict.reason).toMatch(/Plan writes no code/);
    }
  });
});

describe('judgeShapeCall on the open read base', () => {
  /** Where Claude Code keeps this project's sessions, under the test's root. */
  const SAVED = 'home/.claude/projects/-checkout';
  let open: ShapeAccess;
  beforeEach(() => {
    const home = access.home;
    const sibling = join(root, 'sibling');
    mkdirSync(join(home, 'Library', 'Application Support'), { recursive: true });
    mkdirSync(sibling, { recursive: true });
    writeFileSync(join(sibling, '.env'), 'TOKEN=1');
    writeFileSync(join(sibling, 'readme.md'), 'hi');
    writeFileSync(join(sibling, '.dev.vars'), 'TOKEN=1');
    writeFileSync(join(root, 'outside', 'prod.txt'), 'TOKEN=1');
    writeFileSync(join(access.checkout, '.env.example'), 'TOKEN=');
    mkdirSync(join(root, 'outside', 'deep'), { recursive: true });
    symlinkSync(join(root, 'outside', 'deep'), join(access.filesDir, 'hop'));
    writeFileSync(join(home, '.zsh_history'), 'ls');
    writeFileSync(join(home, 'Library', 'Application Support', 'x'), 'x');
    symlinkSync(join(sibling, '.env'), join(root, 'outside', 'notes'));
    symlinkSync(join(root, 'outside', 'prod.txt'), join(root, 'outside', '.env'));
    open = {
      ...access,
      protectedReads: [access.protectedReads[0] ?? '', join(home, '.ssh'), join(home, '.claude')],
      ownSession: { configDir: join(home, '.claude'), providerSessionId: 'own-id' },
      secretPatterns: [join(home, 'tools', '*', 'etc')],
      openReads: {
        scope: 'machine',
        projects: [access.checkout, sibling],
        secretFiles: [join(sibling, '.env'), join(sibling, '.dev.vars')],
        credentialStores: [join(home, '.ssh'), join(home, '.zsh_history')],
        closedRegions: [join(home, 'Library'), '/Volumes'],
        templates: [],
      },
    };
  });

  const refusal = (verdict: ReturnType<typeof judgeShapeCall>): string =>
    verdict.decision === 'deny' ? verdict.reason : '';

  it.each<[string, string, Record<string, string>, 'allow' | RegExp]>([
    ['an outside plain file', 'Read', { file_path: 'sibling/readme.md' }, 'allow'],
    ['a sibling .env', 'Read', { file_path: 'sibling/.env' }, /sibling\/\.env.*secret/],
    ['a secret by its own path', 'Read', { file_path: 'outside/prod.txt' }, 'allow'],
    ['a link named .env', 'Read', { file_path: 'outside/.env' }, /secret/],
    ['a link named notes to a .env', 'Read', { file_path: 'outside/notes' }, /secret/],
    ['an ssh key', 'Read', { file_path: 'home/.ssh/id_ed25519' }, /secret/],
    ['the shell history', 'Read', { file_path: 'home/.zsh_history' }, /secret/],
    [
      'a closed region',
      'Read',
      { file_path: 'home/Library/Application Support/x' },
      /request_read/,
    ],
    ['a glob of home', 'Glob', { path: 'home', pattern: '*' }, 'allow'],
    [
      'a glob of a closed region',
      'Glob',
      { path: 'home/Library/Application Support', pattern: '*' },
      /request_read/,
    ],
    ['a grep outside the checkout', 'Grep', { path: 'sibling', pattern: 'x' }, /rg in a command/],
    ['a grep of the checkout', 'Grep', { path: 'checkout/src', pattern: 'a' }, 'allow'],
    ['the checkout template', 'Read', { file_path: 'checkout/.env.example' }, 'allow'],
    ['an outside .dev.vars', 'Read', { file_path: 'sibling/.dev.vars' }, /secret/],
    ['its own saved result', 'Read', { file_path: `${SAVED}/own-id/tool-results/a.txt` }, 'allow'],
    [
      'a grep of its own saved result',
      'Grep',
      { path: `${SAVED}/own-id/tool-results/a.txt`, pattern: 'x' },
      'allow',
    ],
    [
      'another session’s saved result',
      'Read',
      { file_path: `${SAVED}/other-id/tool-results/a.txt` },
      /protected path/,
    ],
    [
      'its own transcript, beside its results',
      'Read',
      { file_path: `${SAVED}/own-id.jsonl` },
      /protected path/,
    ],
    [
      'a .. out of its own results',
      'Read',
      { file_path: `${SAVED}/own-id/tool-results/../../other-id/tool-results/a.txt` },
      /protected path/,
    ],
    ['a toolchain secret pattern', 'Read', { file_path: 'home/tools/v1/etc/npmrc' }, /secret/],
    [
      'a grep through a link and ..',
      'Grep',
      { path: 'shapes/shp_own/files/hop/..', pattern: 'x' },
      /rg in a command/,
    ],
  ])('%s', (_name, tool, input, want) => {
    const resolved = Object.fromEntries(
      Object.entries(input).map(([key, value]) => [
        key,
        key === 'file_path' || key === 'path' ? `${root}/${value}` : value,
      ]),
    );
    const verdict = judgeShapeCall(call(tool, resolved), open);
    if (want === 'allow') expect(verdict.decision).toBe('allow');
    else expect(refusal(verdict)).toMatch(want);
  });

  it('reads its own background commands’ output, and no other session’s', () => {
    // Claude Code's folder for a session's background output, under the temp dir the session was given.
    const tasksOf = (tempDir: string, id: string): string =>
      join(
        root,
        'tmp',
        tempDir,
        `claude-${String(process.getuid?.())}`,
        access.checkout.replace(/[^a-zA-Z0-9]/g, '-'),
        id,
        'tasks',
      );
    const own = tasksOf('own', 'own-id');
    const sameTemp = tasksOf('own', 'other-id');
    const other = tasksOf('other', 'other-id');
    for (const dir of [own, sameTemp, other]) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'b1.output'), 'ready');
    }
    symlinkSync(join(access.home, '.ssh', 'id_ed25519'), join(own, 'key.output'));
    symlinkSync(join(other, 'b1.output'), join(own, 'other.output'));
    const ownSession = {
      configDir: join(access.home, '.claude'),
      providerSessionId: 'own-id',
      tempDir: join(root, 'tmp', 'own'),
    };
    const read = (file: string, base: ShapeAccess): string => {
      const verdict = judgeShapeCall(call('Read', { file_path: file }), { ...base, ownSession });
      return verdict.decision === 'deny' ? verdict.reason : verdict.decision;
    };

    expect(read(join(own, 'b1.output'), open)).toBe('allow');
    expect(read(join(own, 'not-written-yet.output'), open)).toBe('allow');
    expect(read(join(other, 'b1.output'), open)).toMatch(/protected path/);
    // Spelled out, since `join` would resolve the `..` before the judge saw it.
    expect(read(`${own}/${relative(own, other)}/b1.output`, open)).toMatch(/protected path/);
    expect(read(join(own, 'other.output'), open)).toMatch(/protected path/);
    expect(read(join(own, 'key.output'), open)).toMatch(/secret/);

    expect(read(join(own, 'b1.output'), access)).toBe('allow');
    expect(read(join(sameTemp, 'b1.output'), access)).toMatch(/a Shape session reads only those/);
    expect(read(join(other, 'b1.output'), access)).toMatch(/a Shape session reads only those/);
  });

  it('still asks about a checkout secret a card may open, which the open base would otherwise allow', () => {
    const secret = join(access.checkout, 'config', 'token.json');
    mkdirSync(join(access.checkout, 'config'), { recursive: true });
    writeFileSync(secret, 'x');
    const judge = fileAccessJudge({
      checkout: access.checkout,
      home: access.home,
      protectedReads: access.protectedReads,
      secretFiles: [secret],
      secretsOnCard: [secret],
      readList: [],
      ...(open.openReads === undefined ? {} : { openReads: open.openReads }),
      configDir: join(root, 'tmp', 'no-claude-config'),
      providerSessionId: null,
      sandboxTemp: { roots: access.sandboxRoots, own: join(root, 'tmp', '10db-ownabc') },
    });
    expect(judge.readAsk('Read', { file_path: secret })).not.toBeNull();
  });

  it('keeps today’s refusal without the open read set', () => {
    const verdict = judgeShapeCall(call('Read', { file_path: path('sibling/readme.md') }), access);
    expect(refusal(verdict)).toContain('a Shape session reads only those');
  });
});
