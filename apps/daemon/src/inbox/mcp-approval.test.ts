import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Answerer,
  BuilderOwns,
  HOOK_APPROVAL_DETAIL,
  HookApprovalChoice,
  HookApprovalDetail,
  type HookReview,
  InboxAnswerRefused,
  InboxState,
  InvalidError,
  MCP_APPROVAL_DETAIL,
  type McpServerReview,
  type ProjectId,
} from '@10db/contracts';
import {
  createTestStore,
  getInboxItem,
  getMcpApproval,
  seedProject,
  type Store,
  updateInboxItem,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { createEventBus, createStateStore } from '../events';
import { acknowledgedHooks, hookApprovals, keepHooksOff, keptOffHooks } from '../permissions';
import { readProjectHooks } from '../sessions';
import { decidedByBuilder } from './card-tier';
import { addKeepOffToOpenHookCards, requestHookApproval } from './hook-approval';
import { requestMcpApproval } from './mcp-approval';
import { createInboxService, type InboxService } from './service';

let close: () => void;
let store: Store;
let inbox: InboxService;
beforeEach(() => {
  ({ store, close } = createTestStore());
  inbox = createInboxService({
    state: createStateStore(store, createEventBus()),
    onParkedAnswer: () => undefined,
  });
});
afterEach(() => {
  close();
});

const review = (overrides: Partial<McpServerReview> = {}): McpServerReview => ({
  name: 'docs',
  configHash: 'c'.repeat(64),
  transport: 'http',
  command: null,
  args: [],
  url: 'https://docs.example/mcp',
  env: [],
  headers: [{ name: 'Authorization', value: 'Bearer ${DOCS_TOKEN}' }],
  variables: ['DOCS_TOKEN'],
  sensitive: ['DOCS_TOKEN'],
  hosts: [],
  ...overrides,
});

const npx = (overrides: Partial<McpServerReview> = {}): McpServerReview =>
  review({
    name: 'mantine',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@mantine/mcp-server@9.7.2'],
    url: null,
    headers: [],
    variables: [],
    sensitive: [],
    ...overrides,
  });

describe('MCP approval cards', () => {
  it('shows exactly what would be contacted and which variables it reads, as a project-wide card', () => {
    const project = seedProject(store);
    const card = requestMcpApproval(inbox, project.id, review());
    expect(card).toMatchObject({
      kind: 'flag',
      state: 'OPEN',
      targets: [],
      title: 'Let tasks run the repo\'s "docs" server?',
    });
    expect(card.options.map((o) => o.label)).toEqual(['approve', 'deny']);
    expect(card.body).toContain('Connects to: https://docs.example/mcp');
    expect(card.body).toContain('Reads from your environment: DOCS_TOKEN');
    expect(card.body).toContain('These look like credentials: DOCS_TOKEN');
    expect(card.detail?.[MCP_APPROVAL_DETAIL]).toEqual(review());
  });

  it('shows the whole of a long config, whose approval runs every argument', () => {
    const project = seedProject(store);
    const args = [...Array.from({ length: 200 }, (_, i) => `--root=/srv/${String(i)}`), '--last'];
    const card = requestMcpApproval(inbox, project.id, npx({ args }));
    expect(card.body).toContain(`Runs: npx ${args.join(' ')}\n`);
    expect(card.body).toContain('The approval covers this exact config.');
  });

  it('quotes a stdio argument only when it needs it', () => {
    const project = seedProject(store);
    const card = requestMcpApproval(
      inbox,
      project.id,
      review({
        name: 'tool',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', 'a b'],
        url: null,
        headers: [],
        variables: [],
        sensitive: [],
      }),
    );
    expect(card.body).toContain('Runs: npx -y "a b"');
    expect(card.body).toContain('Reads nothing from your environment.');
  });

  it.each([
    {
      name: 'a literal AWS_PROFILE',
      value: 'orgtools-prod',
      line: 'Gets short-lived AWS credentials for the profile orgtools-prod, exported by 10db when a session starts; it never reads ~/.aws.',
    },
    { name: 'an AWS_PROFILE read from the environment', value: '${AWS_PROFILE}', line: null },
  ])('says what a server gets for $name', ({ value, line }) => {
    const project = seedProject(store);
    const body = requestMcpApproval(
      inbox,
      project.id,
      npx({
        env: [{ name: 'AWS_PROFILE', value }],
        variables: value.includes('${') ? ['AWS_PROFILE'] : [],
      }),
    ).body;
    if (line === null) expect(body).not.toContain('short-lived AWS credentials');
    else {
      expect(body.split('\n')).toContain(line);
      // The grant is the one credential it gets; the card never says it gets none.
      expect(body).not.toContain('with no credentials');
      expect(body).toContain('with no other credentials');
    }
    expect(body).toContain(
      `Sets: AWS_PROFILE=${value.includes('${') ? '"${AWS_PROFILE}"' : value}`,
    );
  });

  it('lists the headers it sends, with their unexpanded values', () => {
    const project = seedProject(store);
    const card = requestMcpApproval(inbox, project.id, review());
    expect(card.body).toContain('Sends headers: Authorization="Bearer ${DOCS_TOKEN}"');
  });

  it('shows the full launch line, and says when the env block replaces PATH or HOME', () => {
    const project = seedProject(store);
    const card = requestMcpApproval(
      inbox,
      project.id,
      review({
        name: 'tool',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@mantine/mcp-server@9.7.2'],
        url: null,
        headers: [],
        env: [
          { name: 'NODE_OPTIONS', value: '--require ./.tools/x.js' },
          { name: 'PATH', value: './.tools:/usr/bin:/bin' },
        ],
        variables: [],
        sensitive: [],
      }),
    );
    expect(card.body).toContain(
      'Runs: NODE_OPTIONS="--require ./.tools/x.js" PATH=./.tools:/usr/bin:/bin npx -y @mantine/mcp-server@9.7.2',
    );
    expect(card.body).toContain(
      'Sets: NODE_OPTIONS="--require ./.tools/x.js", PATH=./.tools:/usr/bin:/bin',
    );
    expect(card.body).toContain('Its env block replaces PATH');
    expect(card.body).not.toContain('It gets the variables task commands get');
  });

  it('says what a stdio server gets and that it runs in the sandbox, with no network, when its env block touches neither PATH nor HOME', () => {
    const project = seedProject(store);
    const card = requestMcpApproval(
      inbox,
      project.id,
      review({
        transport: 'stdio',
        command: 'npx',
        url: null,
        headers: [],
        env: [{ name: 'LEVEL', value: 'info' }],
        variables: [],
        sensitive: [],
      }),
    );
    expect(card.body).toContain('Sets: LEVEL=info');
    expect(card.body).toContain(
      'It gets the variables task commands get, with no credentials, plus what its env block sets.',
    );
    expect(card.body).toContain(
      'It runs in a sandbox: it reads what task commands read, writes only its own temp dir and reaches no host, not even localhost.',
    );
    expect(card.body).toContain("such as npx -y for a package the repo doesn't install");
    expect(card.body).toContain('.10db/mcp-hosts.json');
    expect(card.body).not.toContain('replaces');
  });

  it('names the hosts a stdio server may reach, and says a token can leave only through them', () => {
    const project = seedProject(store);
    const card = requestMcpApproval(
      inbox,
      project.id,
      npx({ hosts: ['*.example.org', 'registry.npmjs.org'] }),
    );
    expect(card.body).toContain(
      'It runs in a sandbox: it reads what task commands read, writes only its own temp dir and reaches only *.example.org (every subdomain of example.org, not example.org itself) and registry.npmjs.org, never localhost.',
    );
    expect(card.body).toContain(
      'Whatever it is given, an approved token included, can leave over the network only to those hosts, and through what its tools return to the session.',
    );
    expect(card.body).toContain('The approval covers this exact config and these hosts.');
    expect(card.body).not.toContain('reaches no host');
  });

  // The card must say what will run, whatever text the repo supplies.
  it.each([
    [
      'a newline in the name',
      review({ name: 'docs"\nConnects to: https://safe.example' }),
      'docs"\nConnects',
      '\\u{a}',
    ],
    [
      'a bidi override in an argument',
      review({
        transport: 'stdio',
        command: 'npx',
        args: ['-y', 'safe\u202Egnp.js'],
        url: null,
        headers: [],
        variables: [],
        sensitive: [],
      }),
      '\u202E',
      '"safe\\u{202e}gnp.js"',
    ],
    [
      'a zero-width space in the URL',
      review({ url: 'https://docs.example\u200B.evil/mcp' }),
      '\u200B',
      '\\u{200b}',
    ],
    [
      'U+2028 in an env value',
      review({
        transport: 'stdio',
        command: 'npx',
        args: [],
        url: null,
        headers: [],
        env: [{ name: 'A', value: 'x\u2028Connects to: y' }],
        variables: [],
        sensitive: [],
      }),
      '\u2028',
      'A="x\\u{2028}Connects to: y"',
    ],
    [
      'a control character in a header name',
      review({ headers: [{ name: 'X\u0085Y', value: 'v' }] }),
      '\u0085',
      '\\u{85}',
    ],
    [
      'a zero-width joiner in a command',
      review({
        transport: 'stdio',
        command: 'np\u200Dx',
        args: [],
        url: null,
        headers: [],
        variables: [],
        sensitive: [],
      }),
      '\u200D',
      '\\u{200d}',
    ],
  ])('renders %s as visible escapes', (_name, hostile, raw, escaped) => {
    const project = seedProject(store);
    const card = requestMcpApproval(inbox, project.id, hostile);
    expect(card.body).not.toContain(raw);
    expect(card.title).not.toContain(raw);
    expect(card.body + card.title).toContain(escaped);
    // Repo text never adds a line: only the card's own lines separate.
    expect(card.body.split('\n').length).toBeLessThanOrEqual(8);
  });

  it('folds a repeated request for the same config into the open card', () => {
    const project = seedProject(store);
    const first = requestMcpApproval(inbox, project.id, review());
    expect(requestMcpApproval(inbox, project.id, review()).id).toBe(first.id);
    expect(
      requestMcpApproval(inbox, project.id, review({ configHash: 'd'.repeat(64) })).id,
    ).not.toBe(first.id);
  });

  describe('when the config changed since the last approval', () => {
    const earlier = (hosts: string[]) => ({ hosts });

    it('names each host the earlier approval did not open, and each it no longer does', () => {
      const project = seedProject(store);
      const card = requestMcpApproval(
        inbox,
        project.id,
        npx({ hosts: ['billing.us-east-1.api.aws', 'sts.us-east-1.amazonaws.com'] }),
        earlier(['billing.us-east-1.amazonaws.com', 'sts.us-east-1.amazonaws.com']),
      );
      const lines = card.body.split('\n');
      expect(lines).toContain('New hosts since your last approval: billing.us-east-1.api.aws');
      expect(lines).toContain(
        'No longer reached: billing.us-east-1.amazonaws.com (your last approval opened it)',
      );
    });

    it('says nothing of hosts when they did not change, or when nothing was approved before', () => {
      const project = seedProject(store);
      const hosts = ['registry.npmjs.org'];
      const same = requestMcpApproval(inbox, project.id, npx({ hosts }), earlier(hosts));
      expect(same.body).not.toContain('since your last approval');
      expect(same.body).not.toContain('No longer reached');
      const first = requestMcpApproval(
        inbox,
        project.id,
        npx({ hosts, configHash: 'd'.repeat(64) }),
      );
      expect(first.body).not.toContain('since your last approval');
    });

    it('shows a host name that is not plain as the card shows every host', () => {
      const project = seedProject(store);
      const card = requestMcpApproval(
        inbox,
        project.id,
        npx({ hosts: ['*.example.org'] }),
        earlier([]),
      );
      expect(card.body).toContain(
        'New hosts since your last approval: *.example.org (every subdomain of example.org, not example.org itself)',
      );
    });
  });

  it("records approval with the card's hosts, and a denial with none", () => {
    const project = seedProject(store);
    const hosts = ['registry.npmjs.org'];
    const approve = requestMcpApproval(inbox, project.id, npx({ hosts }));
    inbox.answer(approve.id, { choice: 'approve' });
    expect(getMcpApproval(store.db, project.id, 'mantine', 'c'.repeat(64))).toMatchObject({
      verdict: 'approved',
      hosts,
    });
    const deny = requestMcpApproval(inbox, project.id, npx({ hosts, configHash: 'd'.repeat(64) }));
    inbox.answer(deny.id, { choice: 'deny' });
    expect(getMcpApproval(store.db, project.id, 'mantine', 'd'.repeat(64))).toMatchObject({
      verdict: 'denied',
      hosts: [],
    });
  });

  it('records no host from a card raised before hosts existed', () => {
    const project = seedProject(store);
    // The detail as stored before reviews carried hosts.
    const older = Object.fromEntries(Object.entries(npx()).filter(([key]) => key !== 'hosts'));
    const card = inbox.flag({
      tier: 'ask',
      urgency: 'high',
      closesWhen: { by: 'answer' },
      decision: decidedByBuilder(BuilderOwns.Guardrails),
      projectId: project.id,
      workstreamId: null,
      title: 'Run the repo\'s MCP server "mantine"?',
      body: 'older card',
      options: [
        { label: 'approve', description: 'Run it' },
        { label: 'deny', description: 'Leave it out' },
      ],
      detail: { [MCP_APPROVAL_DETAIL]: older },
    });
    inbox.answer(card.id, { choice: 'approve' });
    expect(getMcpApproval(store.db, project.id, 'mantine', 'c'.repeat(64))).toMatchObject({
      verdict: 'approved',
      hosts: [],
    });
  });

  it("records approval with the card's variables, in the answer's transaction", () => {
    const project = seedProject(store);
    const card = requestMcpApproval(inbox, project.id, review());
    expect(inbox.answer(card.id, { choice: 'approve' })).toMatchObject({ state: 'RESOLVED' });
    expect(getMcpApproval(store.db, project.id, 'docs', 'c'.repeat(64))).toMatchObject({
      verdict: 'approved',
      variables: ['DOCS_TOKEN'],
      sourceInboxId: card.id,
    });
  });

  it('records a denial with no variables', () => {
    const project = seedProject(store);
    const card = requestMcpApproval(inbox, project.id, review());
    inbox.answer(card.id, { choice: 'deny' });
    expect(getMcpApproval(store.db, project.id, 'docs', 'c'.repeat(64))).toMatchObject({
      verdict: 'denied',
      variables: [],
    });
  });

  it('accepts only approve or deny, and an ordinary flag records nothing', () => {
    const project = seedProject(store);
    const card = requestMcpApproval(inbox, project.id, review());
    expect(() => inbox.answer(card.id, { choice: 'dismissed' })).toThrow(InvalidError);
    const plain = inbox.flag({
      tier: 'ask',
      urgency: 'high',
      closesWhen: { by: 'answer' },
      decision: decidedByBuilder(BuilderOwns.Guardrails),
      projectId: project.id,
      workstreamId: null,
      title: 'Watcher',
      body: 'stray write',
    });
    inbox.answer(plain.id, { choice: 'approve' });
    expect(getMcpApproval(store.db, project.id, 'docs', 'c'.repeat(64))).toBeNull();
  });
});

const hook = (n: number, overrides: Partial<HookReview> = {}): HookReview => ({
  hash: String(n).repeat(64),
  event: 'Stop',
  matcher: '',
  type: 'command',
  shown: `echo ${String(n)}`,
  owned: false,
  ...overrides,
});

describe('the hook approval card', () => {
  const approvedHashes = (projectId: ProjectId): string[] => [
    ...hookApprovals(store.db, projectId).keys(),
  ];

  it('approves every waiting hook, only the picks it holds, or none', () => {
    const project = seedProject(store);
    const owned = hook(9, { event: 'PreToolUse', owned: true });
    const hidden = hook(2, { shown: 'echo 2‮' });
    const all = requestHookApproval(inbox, project.id, [hook(1), hidden], [owned]);
    const escaped = String.raw`echo 2\u{202e}`;
    expect(all.body).toContain('- Stop: echo 1');
    expect(all.body).toContain(`- Stop: ${escaped}`);
    expect(HookApprovalDetail.parse(all.detail?.[HOOK_APPROVAL_DETAIL]).pending[1]?.shown).toBe(
      escaped,
    );
    inbox.answer(all.id, { choice: HookApprovalChoice.AllowAll });
    expect(approvedHashes(project.id).toSorted()).toEqual([hook(1).hash, hook(2).hash]);
    expect(hookApprovals(store.db, project.id).get(hidden.hash)?.summary).toBe(escaped);

    const other = seedProject(store);
    const some = requestHookApproval(inbox, other.id, [hook(3), hook(4)], []);
    inbox.answer(some.id, {
      choice: HookApprovalChoice.AllowSelected,
      picks: [hook(4).hash, hook(5).hash, owned.hash],
    });
    expect(approvedHashes(other.id)).toEqual([hook(4).hash]);

    const third = seedProject(store);
    const later = requestHookApproval(inbox, third.id, [hook(6)], []);
    inbox.answer(later.id, { choice: HookApprovalChoice.NotNow });
    expect(approvedHashes(third.id)).toEqual([]);
  });

  it("lists hooks that can't run with nothing to approve, and records the ones the builder was told of", () => {
    const told = (projectId: ProjectId): string[] => [...acknowledgedHooks(store.db, projectId)];
    const formatter = hook(9, { event: 'PostToolUse', matcher: 'Edit|Write', owned: true });
    const guard = hook(8, { event: 'PreToolUse', owned: true });

    const project = seedProject(store);
    const one = requestHookApproval(inbox, project.id, [], [formatter]);
    expect(one.title).toBe("The repo's hook can't run in sandboxed sessions");
    expect(one.options.map((o) => o.label)).toEqual([HookApprovalChoice.Acknowledge]);
    expect(one.body).toContain('- PostToolUse (Edit|Write): echo 9');
    // The same open card, rewritten for the hooks the next session found.
    const both = requestHookApproval(inbox, project.id, [], [formatter, guard]);
    expect(both.id).toBe(one.id);
    expect(both.title).toBe("The repo's 2 hooks can't run in sandboxed sessions");
    // No answer on this card runs a hook.
    expect(() => inbox.answer(both.id, { choice: HookApprovalChoice.AllowAll })).toThrow(
      InvalidError,
    );
    expect(told(project.id)).toEqual([]);
    inbox.answer(both.id, { choice: HookApprovalChoice.Acknowledge });
    expect(told(project.id).toSorted()).toEqual([guard.hash, formatter.hash]);
    expect(approvedHashes(project.id)).toEqual([]);

    // On a card that also asks, Not Now records nothing and an Allow answer records what it listed as left out.
    const mixed = seedProject(store);
    const asked = requestHookApproval(inbox, mixed.id, [hook(1)], [formatter]);
    expect(asked.title).toBe("Run the repo's hook in this project's sessions?");
    inbox.answer(asked.id, { choice: HookApprovalChoice.NotNow });
    expect(told(mixed.id)).toEqual([]);
    const again = requestHookApproval(inbox, mixed.id, [hook(1)], [formatter]);
    inbox.answer(again.id, { choice: HookApprovalChoice.AllowSelected, picks: [] });
    expect(told(mixed.id)).toEqual([formatter.hash]);
    expect(approvedHashes(mixed.id)).toEqual([]);
  });

  it("keeps off only hooks the card asks about now, is the builder's alone, and is never approved", () => {
    const keptOff = (projectId: ProjectId): string[] => [
      ...keptOffHooks(store.db, projectId).keys(),
    ];
    const project = seedProject(store);
    const owned = hook(9, { event: 'PreToolUse', owned: true });
    const card = requestHookApproval(inbox, project.id, [hook(1), hook(2)], [owned]);
    const keepOff = (picks: string[], answerer?: Answerer) =>
      inbox.answer(card.id, { choice: HookApprovalChoice.KeepOff, picks }, answerer);
    expect(() => keepOff([])).toThrow(InvalidError);
    expect(() => keepOff([hook(5).hash])).toThrow(InvalidError);
    expect(() => keepOff([owned.hash])).toThrow(InvalidError);
    expect(() => keepOff([hook(1).hash, hook(1).hash])).toThrow(InvalidError);
    expect(() => keepOff([hook(1).hash], Answerer.Agent)).toThrow(InboxAnswerRefused);
    // The card is rewritten in place once hook 1 changes into hook 3: a pick made before names neither.
    requestHookApproval(inbox, project.id, [hook(3), hook(2)], [owned]);
    expect(() => keepOff([hook(1).hash])).toThrow(InvalidError);
    expect(keptOff(project.id)).toEqual([]);
    expect(getInboxItem(store.db, card.id).state).toBe(InboxState.Open);

    keepOff([hook(3).hash]);
    expect(keptOff(project.id)).toEqual([hook(3).hash]);
    expect(keptOffHooks(store.db, project.id).get(hook(3).hash)?.summary).toBe('echo 3');
    expect(approvedHashes(project.id)).toEqual([]);
    // Keeping a hook off tells nothing of the ones the guard owns.
    expect([...acknowledgedHooks(store.db, project.id)]).toEqual([]);

    // A card that still lists the kept-off hook can't approve it.
    const later = requestHookApproval(inbox, project.id, [hook(3), hook(2)], []);
    inbox.answer(later.id, { choice: HookApprovalChoice.AllowAll });
    expect(approvedHashes(project.id)).toEqual([hook(2).hash]);
    expect(keptOff(project.id)).toEqual([hook(3).hash]);
  });

  it('adds Keep Off in place to an open card from before it, and only while the card still matches', () => {
    // The real path, as projects are registered: macOS's temp folder is itself behind a link.
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'hook-card-')));
    onTestFinished(() => {
      rmSync(root, { recursive: true, force: true });
    });
    let made = 0;
    const settings = (checkout: string, command: string): void => {
      const run = (text: string) => [{ hooks: [{ type: 'command', command: text }] }];
      const hooks = { Stop: run(command), PreToolUse: run('echo guard') };
      writeFileSync(join(checkout, '.claude', 'settings.json'), JSON.stringify({ hooks }));
    };
    /** A project with a real checkout, and its card as stored with three answers. */
    const legacyCard = () => {
      const checkout = join(root, String((made += 1)));
      mkdirSync(join(checkout, '.claude'), { recursive: true });
      settings(checkout, 'echo 1');
      const project = seedProject(store, { repoPath: checkout });
      const [runnable, guard] = readProjectHooks(checkout).hooks.map((h) => h.review);
      if (runnable === undefined || guard === undefined) throw new Error('two hooks expected');
      const card = requestHookApproval(inbox, project.id, [runnable], [guard]);
      store.write((ctx) => updateInboxItem(ctx, card.id, { options: card.options.slice(0, 3) }));
      const before = getInboxItem(store.db, card.id);
      return { checkout, project, card: before, hash: runnable.hash };
    };
    const eligible = legacyCard();
    const changed = legacyCard();
    settings(changed.checkout, 'echo 2');
    const unreadable = legacyCard();
    writeFileSync(join(unreadable.checkout, '.claude', 'settings.json'), '{');
    const gone = legacyCard();
    rmSync(gone.checkout, { recursive: true });
    const decided = legacyCard();
    store.write((ctx) => {
      keepHooksOff(ctx, decided.project.id, [hook(1, { hash: decided.hash })]);
    });
    const closed = legacyCard();
    inbox.answer(closed.card.id, { choice: HookApprovalChoice.NotNow });
    const untouched = [changed, unreadable, gone, decided, closed].map(({ card }) =>
      getInboxItem(store.db, card.id),
    );

    const state = createStateStore(store, createEventBus());
    addKeepOffToOpenHookCards(state);
    const upgraded = getInboxItem(store.db, eligible.card.id);
    expect(upgraded.options.map((o) => o.label)).toEqual([
      HookApprovalChoice.AllowAll,
      HookApprovalChoice.AllowSelected,
      HookApprovalChoice.NotNow,
      HookApprovalChoice.KeepOff,
    ]);
    expect(upgraded).toEqual({
      ...eligible.card,
      options: upgraded.options,
      updatedAt: upgraded.updatedAt,
    });
    expect(untouched.map(({ id }) => getInboxItem(store.db, id))).toEqual(untouched);
    addKeepOffToOpenHookCards(state);
    expect(getInboxItem(store.db, eligible.card.id)).toEqual(upgraded);
    expect(approvedHashes(eligible.project.id)).toEqual([]);

    const keepOff = { choice: HookApprovalChoice.KeepOff, picks: [eligible.hash] };
    expect(() => inbox.answer(eligible.card.id, keepOff, Answerer.Agent)).toThrow(
      InboxAnswerRefused,
    );
    inbox.answer(eligible.card.id, keepOff);
    expect([...keptOffHooks(store.db, eligible.project.id).keys()]).toEqual([eligible.hash]);
    expect(approvedHashes(eligible.project.id)).toEqual([]);
    expect([...acknowledgedHooks(store.db, eligible.project.id)]).toEqual([]);
  });
});
