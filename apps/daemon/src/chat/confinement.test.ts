import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHAT_MOVING, JudgeKind, WAITING_FOR_CHOICE, type WorkPlace } from '@10db/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { fileAccessJudge } from '../sandbox';
import { judgeReviewerCall, judgeShapeCall, type ShapeAccess } from '../shape';
import type { PatchHunk } from '../trust';
import { CHAT_GIT_REFUSAL } from './git-rule';
import {
  BRANCH_RUNS_INSIDE,
  CHAT_ONLY_RUNS_OUTSIDE,
  CHAT_TURN_ENDED,
  OUTSIDE_NEEDS_A_TURN,
  chatFolderInUse,
  judgeChatCall,
  type ChatPlace,
} from './confinement';

// Sessions spec §7.3: a chat edits only while its turn holds Your folder, on the real path of each file, and
// never git state or a protected path; a turn that doesn't hold is told who does.

let dir: TempDir;
let checkout: string;
let access: ShapeAccess;

beforeAll(() => {
  dir = tempDir('chat-confinement');
  checkout = join(dir.path, 'checkout');
  mkdirSync(join(checkout, 'src'), { recursive: true });
  mkdirSync(join(checkout, '.git'), { recursive: true });
  writeFileSync(join(checkout, 'src', 'a.ts'), 'a\n');
  writeFileSync(join(checkout, '.git', 'config'), '[core]\n');
  mkdirSync(join(dir.path, 'outside'));
  symlinkSync(join(dir.path, 'outside'), join(checkout, 'link'));
  // A link whose target does not exist yet: a write through it creates the target.
  symlinkSync(join(dir.path, 'outside', 'not-yet'), join(checkout, 'dangling'));
  mkdirSync(join(checkout, '.claude'));
  writeFileSync(join(checkout, '.claude', 'settings.json'), '{}\n');
  mkdirSync(join(dir.path, 'home'));
  const base = {
    checkout,
    home: join(dir.path, 'home'),
    protectedReads: [] as string[],
    filesDir: join(dir.path, 'files'),
    sandboxRoots: [join(dir.path, 'tmp')],
  };
  access = {
    ...base,
    judge: JudgeKind.Native,
    commands: {
      protectedPaths: [],
      fileAccess: fileAccessJudge({
        checkout,
        home: base.home,
        protectedReads: [],
        readList: [],
        systemDocRoots: [],
        configDir: join(dir.path, 'no-claude-config'),
        providerSessionId: null,
        sandboxTemp: { roots: base.sandboxRoots, own: join(dir.path, 'tmp', '10db-own') },
      }),
    },
  };
});
afterAll(() => {
  dir.cleanup();
});

/** A session's place as the hook reads it; `firstChanges` counts the questions its first changes asked. */
const placeOf = (over: Partial<ChatPlace> & { place: WorkPlace | null }): ChatPlace => ({
  holds: () => false,
  current: () => true,
  writable: false,
  heldBy: () => null,
  notes: null,
  firstChange: () => undefined,
  ...over,
  // The checkout is made once the suite starts.
  get root() {
    return checkout;
  },
  get checkout() {
    return checkout;
  },
});
const holding: ChatPlace = placeOf({ place: 'here', holds: () => true, writable: true });
const notHolding: ChatPlace = placeOf({
  place: 'here',
  heldBy: () => 'the task ‘Bump vite’',
});

const edit = (
  tool: string,
  path: string,
  more: Partial<{ agentId: string; hunk: PatchHunk }> = {},
) => ({
  toolName: tool,
  input: tool === 'NotebookEdit' ? { notebook_path: path } : { file_path: path },
  ...more,
});

describe('a session that was opened able to write', () => {
  const ended: ChatPlace = placeOf({
    place: 'here',
    writable: true,
  });

  it.each([
    ['Bash', { command: 'echo x >> src/a.ts' }],
    ['Read', { file_path: 'src/a.ts' }],
    ['Agent', { prompt: 'go' }],
    ['mcp__10db__commit_changes', {}],
  ])('refuses a %s call once its turn no longer holds the folder', (toolName, input) => {
    expect(judgeChatCall({ toolName, input, cwd: checkout }, access, ended)).toEqual({
      decision: 'deny',
      reason: CHAT_TURN_ENDED,
    });
  });

  it('still lets a session opened read-only read', () => {
    const call = { toolName: 'Read', input: { file_path: join(checkout, 'src', 'a.ts') } };
    expect(judgeChatCall(call, access, notHolding).decision).toBe('allow');
  });
});

describe('a chat’s edits', () => {
  it.each([
    ['Edit', 'src/a.ts'],
    ['Write', 'src/new.ts'],
    ['NotebookEdit', 'src/nb.ipynb'],
    ['Write', 'src/deeper/than/yet/new.ts'],
  ])('allows %s of %s while its turn holds the folder', (tool, rel) => {
    expect(judgeChatCall(edit(tool, join(checkout, rel)), access, holding)).toEqual({
      decision: 'allow',
    });
  });

  it.each([
    ['a path in .git', join('.git', 'config')],
    ['a path under .git that does not exist', join('.git', 'hooks', 'pre-commit')],
    ["a nested repository's hook", join('vendor', 'x', '.git', 'hooks', 'pre-commit')],
    ["a submodule's gitfile", join('sub', '.git')],
    ['a file outside the checkout', join('..', 'outside', 'x')],
    ['a file reached through a link out of the checkout', join('link', 'x')],
    ['a relative path that climbs out', join('src', '..', '..', 'x')],
    ['a dangling link whose target is outside', 'dangling'],
    ['a Claude Code configuration path', join('.claude', 'settings.json')],
  ])('refuses %s while its turn holds the folder', (_name, rel) => {
    const verdict = judgeChatCall(edit('Edit', join(checkout, rel)), access, holding);
    expect(verdict.decision).toBe('deny');
  });

  it.each([
    ['MultiEdit', 'file_path'],
    ['NotebookEdit', 'notebook_path'],
  ])(
    'judges %s on its own path field, even when the other field names a safe file',
    (tool, field) => {
      const inside = join(checkout, 'src', 'a.ts');
      const git = join(checkout, '.git', 'config');
      expect(
        judgeChatCall({ toolName: tool, input: { [field]: inside } }, access, holding),
      ).toEqual({
        decision: 'allow',
      });
      const other = field === 'file_path' ? 'notebook_path' : 'file_path';
      const crafted = { [field]: git, [other]: inside };
      expect(judgeChatCall({ toolName: tool, input: crafted }, access, holding).decision).toBe(
        'deny',
      );
    },
  );

  it('lets Claude Code’s own bookkeeping through, a background subagent’s hand-back included', () => {
    for (const toolName of ['SubagentHandback', 'TodoWrite', 'ToolSearch', 'TaskStop'])
      expect(
        judgeChatCall({ toolName, input: {}, agentId: 'sub-1' }, access, holding).decision,
      ).toBe('allow');
    // SendMessage reaches other Claude sessions, so it is not bookkeeping.
    expect(judgeChatCall({ toolName: 'SendMessage', input: {} }, access, holding).decision).toBe(
      'deny',
    );
  });

  it('names a tool it does not know as none of this chat’s, not as a read-only chat', () => {
    const verdict = judgeChatCall({ toolName: 'Teleport', input: {} }, access, holding);
    expect(verdict.decision).toBe('deny');
    expect(JSON.stringify(verdict)).not.toContain('changes nothing');
  });

  describe.runIf(process.platform === 'darwin')(
    'on a file system that folds case and Unicode',
    () => {
      it('refuses git state however its name is spelled', () => {
        for (const rel of [join('.GIT', 'config'), join('.Git', 'hooks', 'pre-commit')])
          expect(judgeChatCall(edit('Edit', join(checkout, rel)), access, holding).decision).toBe(
            'deny',
          );
      });

      it('allows a file inside the checkout spelled in another case or normalisation', () => {
        writeFileSync(join(checkout, 'src', 'é.ts'), 'e\n');
        for (const rel of [join('SRC', 'a.ts'), join('src', 'e\u0301.ts')])
          expect(judgeChatCall(edit('Edit', join(checkout, rel)), access, holding)).toEqual({
            decision: 'allow',
          });
      });
    },
  );

  it('reads a home-relative name as Claude Code does, outside the checkout', () => {
    expect(judgeChatCall(edit('Write', '~/x'), access, holding).decision).toBe('deny');
    expect(judgeChatCall(edit('Write', '~'), access, holding).decision).toBe('deny');
  });

  it.each(['Edit', 'Write', 'NotebookEdit'])(
    'refuses %s while another holder has the folder, naming it',
    (tool) => {
      expect(judgeChatCall(edit(tool, join(checkout, 'src/a.ts')), access, notHolding)).toEqual({
        decision: 'deny',
        reason: chatFolderInUse('the task ‘Bump vite’'),
      });
    },
  );

  it('holds a subagent’s edit to the same rule', () => {
    const call = edit('Edit', join(checkout, 'src/a.ts'), { agentId: 'sub-1' });
    expect(judgeChatCall(call, access, notHolding).decision).toBe('deny');
    expect(judgeChatCall(call, access, holding).decision).toBe('allow');
  });

  it('keeps refusing every write where no folder is given', () => {
    expect(judgeChatCall(edit('Edit', join(checkout, 'src/a.ts')), access).decision).toBe('deny');
  });

  it('reads the hold at each call', () => {
    let held = true;
    const folder = placeOf({
      place: 'here',
      holds: () => held,
      writable: true,
      heldBy: () => 'the pass ‘P’',
    });
    const call = edit('Write', join(checkout, 'src/new.ts'));
    expect(judgeChatCall(call, access, folder).decision).toBe('allow');
    held = false;
    expect(judgeChatCall(call, access, folder).decision).toBe('deny');
  });
});

// The one place outside its checkout a session without Full access writes: the folder its project names for notes.
describe('a session’s edits in the project’s notes folder', () => {
  let notes: string;
  beforeAll(() => {
    notes = join(dir.path, 'notes');
    mkdirSync(notes);
    mkdirSync(join(dir.path, 'notes-old'));
    writeFileSync(join(notes, 'plan.md'), 'a\n');
    symlinkSync(join(dir.path, 'outside'), join(notes, 'link'));
    mkdirSync(join(notes, 'sub', '.claude'), { recursive: true });
    symlinkSync(join(notes, 'sub', '.claude'), join(notes, 'linked'));
  });
  const withNotes = (over: Partial<ChatPlace> & { place: WorkPlace | null }): ChatPlace => ({
    ...placeOf(over),
    root: checkout,
    checkout,
    notes: { folder: notes },
  });
  const inTurn = { place: 'here', holds: () => true, writable: true } as const;

  it.each<{ name: string; over: Partial<ChatPlace> & { place: WorkPlace | null } }>([
    { name: 'while its turn holds the checkout', over: inTurn },
    { name: 'while it only reads', over: { place: null } },
    { name: 'while another holds the checkout', over: { place: 'here', heldBy: () => 'a task' } },
    { name: 'on its own branch', over: { ...inTurn, place: 'branch' } },
  ])('makes and changes files there $name, asking nothing', ({ over }) => {
    const questions: string[] = [];
    const folder = withNotes({ ...over, firstChange: () => questions.push('asked') });
    for (const call of [
      edit('Write', join(notes, 'plans', 'new.md')),
      edit('Edit', join(notes, 'plan.md')),
      edit('Edit', join(notes, 'plans', 'new.md'), { hunk: 'add' }),
      edit('Edit', join(notes, 'plan.md'), { hunk: 'update' }),
    ])
      // Settled, since auto mode and 10db's judge may refuse a write outside the checkout.
      expect(judgeChatCall(call, access, folder)).toEqual({
        decision: 'allow',
        settled: expect.any(String) as string,
      });
    expect(questions).toEqual([]);
  });

  // A Codex patch comes here as one edit per file, whatever it does to the file, and git keeps no copy of a note.
  it.each([
    { hunk: 'delete', command: 'rm plan.md' },
    { hunk: 'move', command: 'mv plan.md old.md' },
  ] as const)(
    'leaves a patch’s $hunk of a note to the judge, and with none refuses it for a command the builder allows',
    ({ hunk, command }) => {
      const on = (judge: JudgeKind, call: Parameters<typeof judgeChatCall>[0]) =>
        judgeChatCall(call, { ...access, judge }, withNotes({ place: null }));
      const patch = edit('Edit', join(notes, 'plan.md'), { hunk });
      expect(on(JudgeKind.Tendb, patch)).toEqual({ decision: 'allow' });
      expect(on(JudgeKind.Rules, patch).decision).toBe('deny');
      const shell = { toolName: 'Bash', input: { command }, cwd: notes };
      expect(on(JudgeKind.Rules, shell).decision).toBe('ask');
    },
  );

  it.each([
    ['a sibling whose name starts the same', join('..', 'notes-old', 'x.md')],
    ['git state inside it', join('.git', 'hooks', 'post-commit')],
    ['a file through a link out of it', join('link', 'x.md')],
    ['a path that climbs out', join('plans', '..', '..', 'x.md')],
    ['any other folder', join('..', 'outside', 'x.md')],
    // What an agent or an editor the builder opens there would load, and run outside any sandbox of 10db's.
    ['Claude Code’s settings', join('.claude', 'settings.json')],
    ['a Claude Code hook deeper in it', join('sub', '.claude', 'hooks', 'x.sh')],
    ['Codex’s configuration', join('.codex', 'config.toml')],
    ['the servers an agent would start', join('sub', '.mcp.json')],
    ['the tasks an editor would run', join('.vscode', 'tasks.json')],
    ['the same through a link inside it', join('linked', 'settings.json')],
  ])('still refuses %s', (_name, rel) => {
    const verdict = judgeChatCall(edit('Write', `${notes}/${rel}`), access, withNotes(inTurn));
    expect(verdict.decision).toBe('deny');
  });

  it('refuses a session that is no longer the chat’s, or whose turn is over', () => {
    const call = edit('Write', join(notes, 'x.md'));
    for (const over of [
      { place: null, current: () => false },
      { place: 'here', current: () => false },
      { place: 'here', writable: true },
    ] as const)
      expect(judgeChatCall(call, access, withNotes(over))).toEqual({
        decision: 'deny',
        reason: CHAT_TURN_ENDED,
      });
  });

  it('says where the session may write when it refuses another folder', () => {
    const outside = edit('Write', join(dir.path, 'outside', 'x.md'));
    const named = judgeChatCall(outside, access, withNotes(inTurn));
    expect('reason' in named && named.reason).toContain(checkout);
    expect('reason' in named && named.reason).toContain(notes);
    const unset = judgeChatCall(outside, access, holding);
    expect('reason' in unset && unset.reason).toContain(checkout);
    expect('reason' in unset && unset.reason).toContain('Settings › General');
    // The project names one that is gone: told to name one, the builder would find it already named.
    const why = '~/gone doesn’t exist.';
    const gone = judgeChatCall(outside, access, placeOf({ ...inTurn, notes: { why } }));
    expect('reason' in gone && gone.reason).toContain(checkout);
    expect('reason' in gone && gone.reason).toContain(why);
  });
});

// Sessions spec §7.3: a chat's shell never writes git or GitHub; the way is its tools.
describe("a chat's shell and git", () => {
  const verdictOf = (command: string) =>
    judgeChatCall({ toolName: 'Bash', input: { command }, cwd: checkout }, access, holding);

  it.each([
    'git commit -m x',
    'git commit --amend --no-edit',
    'git push origin HEAD',
    'git push --force',
    'git -C . push',
    'git branch topic',
    'git switch main',
    'git checkout -b topic',
    'git merge topic',
    'git reset --hard',
    'git add .',
    'git stash',
    'git pull',
    'git tag v1',
    'git rebase main',
    'env git push',
    'command git commit -m x',
    'sh -c "git commit -am x"',
    'bash -lc "cd . && git push"',
    'git status && git commit -m x',
    'gh pr create --title x --body y',
    'gh pr merge 12 --squash',
    'gh api -X POST repos/o/r/issues',
    'gh api repos/o/r/issues -f title=x',
    'gh release create v1',
    'git config user.name x',
    'git config --unset user.name',
    'git config --global --add a.b c',
    'git config --edit',
    'git config edit',
    'git config user.$X',
    "git config user.name '>x'",
    "git tag '>x'",
    'git stash drop',
    'git stash push',
    'git remote add o u',
    'git remote set-url o u',
    'git worktree add ../x',
    'git reflog expire --all',
    'git tag -d v1',
    'git tag -l -d v1',
    'git symbolic-ref HEAD refs/heads/x',
    'F=$(git push 2>/dev/null)',
    'F=$(ls 2>/dev/null) git push',
    "bash <<'E'\ngit commit -m x\nE",
    "python3 - <<'E'\nif n<3:\ngit push\nE",
    "cat > x.sh <<'E'\nenv >y git push\nE",
    'cat > x.sh <<E\nif n<3 $(git push)\nE',
  ])('refuses %s and names the chat’s tools', (command) => {
    expect(verdictOf(command)).toEqual({ decision: 'deny', reason: CHAT_GIT_REFUSAL });
  });

  it.each([
    'git status',
    'git diff HEAD~1',
    'git log --oneline -5',
    'git show HEAD:src/a.ts',
    'git branch --show-current',
    'git status && git diff',
    'gh pr view 12',
    'gh api repos/o/r/pulls',
    'git check-ignore -v a',
    'git config --global --get init.templateDir',
    'git config get user.name',
    'git config user.name',
    'git merge-base HEAD main',
    'git remote -v',
    'git stash list',
    'git worktree list',
    'git reflog',
    'git tag -l',
    'git symbolic-ref --short HEAD 2>/dev/null',
    'git config --get user.name 2>/dev/null',
    'F=$(ls src 2>/dev/null | head -1); echo "$F"',
    'python3 - <<\'E\'\ndef f(n) -> int:\n  if n<3:\n    print(f"<{n}>")\nE',
  ])('lets %s, which changes nothing outside the sandbox, run', (command) => {
    expect(verdictOf(command).decision).toBe('allow');
  });

  it.each([
    'git -c core.pager=sh status',
    'git --git-dir=/x status',
    'git diff --output=out.txt',
    'git grep -O sh foo',
    'git diff-tree --output=x HEAD',
    'git config --list',
    'git config --get http.extraheader',
    'gh auth status --show-token',
  ])('keeps its own words for %s, which is about running a program or a secret', (command) => {
    const verdict = verdictOf(command);
    expect(verdict.decision).toBe('deny');
    expect('reason' in verdict && verdict.reason).not.toBe(CHAT_GIT_REFUSAL);
  });

  it('leaves Plan’s words alone: only a chat names its tools', () => {
    const verdict = judgeShapeCall(
      { toolName: 'Bash', toolInput: { command: 'git commit -m x' } },
      access,
    );
    expect('reason' in verdict && verdict.reason).not.toContain('make_branch');
  });
});

// A chat's command outside the sandbox: asked about only from the chat itself, holding the checkout where it works
// there, and with nothing keeping a turn out of it where the session has no place yet.
describe("a chat's command outside the sandbox", () => {
  let asking: ShapeAccess;
  beforeAll(() => {
    asking = { ...access, unsandboxed: 'ask' };
  });
  const outside = { command: 'pnpm test', dangerouslyDisableSandbox: true };
  const flagged = (agentId?: string) => ({
    toolName: 'Bash',
    input: outside,
    cwd: checkout,
    ...(agentId === undefined ? {} : { agentId }),
  });
  const moving = placeOf({ place: 'moving', holds: () => true, writable: true });
  const onBranch = placeOf({ place: 'branch', holds: () => true, writable: true });
  const unwritable = placeOf({ place: 'here', holds: () => true });
  const lost = placeOf({ place: 'here', writable: true, current: () => false });

  it.each([
    ['the chat holding its checkout', flagged(), holding, 'ask', undefined],
    ['a subagent', flagged('agent-1'), holding, 'deny', CHAT_ONLY_RUNS_OUTSIDE],
    ['a session that only reads', flagged(), placeOf({ place: null }), 'ask', undefined],
    ['one asked where its files go', flagged(), placeOf({ place: 'choosing' }), 'ask', undefined],
    [
      'a reading session whose checkout a task holds',
      flagged(),
      placeOf({ place: null, heldBy: () => 'the task “Fix it”' }),
      'deny',
      chatFolderInUse('the task “Fix it”'),
    ],
    [
      'an older session of a reading chat',
      flagged(),
      placeOf({ place: null, current: () => false }),
      'deny',
      CHAT_TURN_ENDED,
    ],
    ['a chat that is moving', flagged(), moving, 'deny', CHAT_MOVING],
    ['a chat on its own branch', flagged(), onBranch, 'deny', BRANCH_RUNS_INSIDE],
    ['a turn that does not hold the checkout', flagged(), lost, 'deny', CHAT_TURN_ENDED],
    ['a session opened read-only whose turn holds it', flagged(), unwritable, 'ask', undefined],
    [
      'one whose turn never took it, once it is free',
      flagged(),
      placeOf({ place: 'here', writable: false, holds: () => false }),
      'deny',
      OUTSIDE_NEEDS_A_TURN,
    ],
  ] as const)('%s', (_name, call, folder, decision, reason) => {
    const verdict = judgeChatCall(call, asking, folder);
    expect(verdict).toMatchObject({ decision });
    if (reason !== undefined) expect(verdict).toMatchObject({ reason });
  });

  it('leaves an ordinary command from a subagent to run as it does', () => {
    const verdict = judgeChatCall(
      { toolName: 'Bash', input: { command: 'git status' }, cwd: checkout, agentId: 'agent-1' },
      asking,
      holding,
    );
    expect(verdict.decision).toBe('allow');
  });

  it('refuses the flagged call without the ask, as before', () => {
    expect(judgeChatCall(flagged(), access, holding).decision).toBe('deny');
  });
});

// Sessions spec §7.3: the tools that reach GitHub ask on every judge, since none is shown whether the builder asked.
describe('a chat’s tools that reach GitHub', () => {
  it.each([
    ['push_branch', JudgeKind.Native, 'ask'],
    ['open_pull_request', JudgeKind.Native, 'ask'],
    ['merge_pull_request', JudgeKind.Native, 'ask'],
    ['push_branch', JudgeKind.Tendb, 'ask'],
    ['open_pull_request', JudgeKind.Tendb, 'ask'],
    ['merge_pull_request', JudgeKind.Tendb, 'ask'],
    ['commit_changes', JudgeKind.Native, 'allow'],
    ['push_branch', JudgeKind.Rules, 'ask'],
    ['open_pull_request', JudgeKind.Rules, 'ask'],
    ['merge_pull_request', JudgeKind.Rules, 'ask'],
    ['commit_changes', JudgeKind.Rules, 'allow'],
    ['make_branch', JudgeKind.Rules, 'allow'],
  ])('%s on a %s judge: %s', (tool, judge, decision) => {
    const verdict = judgeChatCall(
      { toolName: `mcp__10db__${tool}`, input: {} },
      { ...access, judge },
      holding,
    );
    expect(verdict.decision).toBe(decision);
  });
});

// The first change asks where the work happens: rows 1, 2, 4 and 8 of the place table, at the guard.
describe('a session that has not chosen where to work', () => {
  const asks = (place: WorkPlace | null, over: Partial<ChatPlace> = {}) => {
    const questions: string[] = [];
    const folder = placeOf({ place, firstChange: () => questions.push('asked'), ...over });
    return { folder, questions };
  };

  it.each<{
    name: string;
    place: WorkPlace | null;
    call: () => Parameters<typeof judgeChatCall>[0];
  }>([
    {
      name: 'an edit while reading',
      place: null,
      call: () => edit('Edit', join(checkout, 'src/a.ts')),
    },
    {
      name: 'a write while choosing',
      place: 'choosing',
      call: () => edit('Write', join(checkout, 'x')),
    },
    {
      name: "a subagent's edit",
      place: null,
      call: () => edit('Edit', join(checkout, 'src/a.ts'), { agentId: 'sub-1' }),
    },
    {
      name: 'make_branch',
      place: null,
      call: () => ({ toolName: 'mcp__10db__make_branch', input: {} }),
    },
    {
      name: 'commit_changes',
      place: 'choosing',
      call: () => ({ toolName: 'mcp__10db__commit_changes', input: {} }),
    },
  ])('asks once and denies with the waiting words: $name', ({ place, call }) => {
    const { folder, questions } = asks(place);
    expect(judgeChatCall(call(), access, folder)).toEqual({
      decision: 'deny',
      reason: WAITING_FOR_CHOICE,
    });
    expect(questions).toEqual(['asked']);
  });

  it.each<{ name: string; call: () => Parameters<typeof judgeChatCall>[0] }>([
    {
      name: 'a Read',
      call: () => ({ toolName: 'Read', input: { file_path: join(checkout, 'src/a.ts') } }),
    },
    { name: 'a push', call: () => ({ toolName: 'mcp__10db__push_branch', input: {} }) },
    {
      name: 'a pull request',
      call: () => ({ toolName: 'mcp__10db__open_pull_request', input: {} }),
    },
  ])('asks nothing for $name', ({ call }) => {
    const { folder, questions } = asks(null);
    judgeChatCall(call(), access, folder);
    expect(questions).toEqual([]);
  });

  it.each<WorkPlace | null>([null, 'choosing'])(
    'refuses every call of an older session with the ended words, asking nothing (%s)',
    (place) => {
      const { folder, questions } = asks(place, { current: () => false });
      for (const call of [
        edit('Edit', join(checkout, 'src/a.ts')),
        { toolName: 'Read', input: { file_path: join(checkout, 'src/a.ts') } },
      ])
        expect(judgeChatCall(call, access, folder)).toEqual({
          decision: 'deny',
          reason: CHAT_TURN_ENDED,
        });
      expect(questions).toEqual([]);
    },
  );

  it('refuses a change while the branch is being made, asking nothing', () => {
    const { folder, questions } = asks('moving');
    expect(judgeChatCall(edit('Edit', join(checkout, 'src/a.ts')), access, folder)).toEqual({
      decision: 'deny',
      reason: CHAT_MOVING,
    });
    expect(questions).toEqual([]);
  });
});

describe('a session on its own branch', () => {
  let worktree: string;
  let onBranch: ChatPlace;
  let branchAccess: ShapeAccess;

  beforeAll(() => {
    worktree = join(dir.path, 'worktree');
    mkdirSync(join(worktree, 'src'), { recursive: true });
    writeFileSync(join(worktree, 'src', 'a.ts'), 'a\n');
    onBranch = {
      ...placeOf({ place: 'branch', holds: () => true, writable: true }),
      root: worktree,
      checkout,
    };
    // The session's sandbox is rooted in the worktree, as `forSession(projectAtCheckout(project, worktree))` makes it.
    branchAccess = {
      ...access,
      checkout: worktree,
      commands: {
        protectedPaths: [],
        fileAccess: fileAccessJudge({
          checkout: worktree,
          home: join(dir.path, 'home'),
          protectedReads: [],
          readList: [],
          systemDocRoots: [],
          configDir: join(dir.path, 'no-claude-config'),
          providerSessionId: null,
          sandboxTemp: { roots: [join(dir.path, 'tmp')], own: join(dir.path, 'tmp', '10db-own') },
        }),
      },
    };
  });

  it('edits its worktree, and an edit aimed at the checkout names the same file there (row 29)', () => {
    expect(judgeChatCall(edit('Edit', join(worktree, 'src/a.ts')), branchAccess, onBranch)).toEqual(
      { decision: 'allow' },
    );
    expect(judgeChatCall(edit('Edit', join(checkout, 'src/a.ts')), branchAccess, onBranch)).toEqual(
      {
        decision: 'deny',
        reason: `This session works in ${worktree} now. The same file is at ${join(worktree, 'src/a.ts')}.`,
      },
    );
  });
});

// Plan in sessions §3, §6: a chat with a plan has Plan's tools, its reviewers' stamp is 10db's bookkeeping
// from the subagent's type, and its folder is read as the chat's is.
describe('a chat with a plan', () => {
  const mcp = (tool: string, more: Partial<{ agentId: string; agentType: string }> = {}) => ({
    toolName: `mcp__10db__${tool}`,
    input: { effortKey: 'e', reviewer: 'scope' },
    ...more,
  });
  const planFolder = () => join(dir.path, 'shapes', 'shp_mine');
  const withPlan = (): ShapeAccess => ({ ...access, planFilesDir: planFolder() });

  beforeAll(() => {
    mkdirSync(planFolder(), { recursive: true });
    mkdirSync(join(dir.path, 'shapes', 'shp_other'), { recursive: true });
    writeFileSync(join(planFolder(), 'notes.txt'), 'x\n');
    writeFileSync(join(dir.path, 'shapes', 'shp_other', 'notes.txt'), 'x\n');
  });

  it.each([
    [
      'a reviewer reports, stamped from its type',
      mcp('report_finding', { agentId: 'a1', agentType: 'tendb-engineering' }),
      'allow',
    ],
    ['the main session cannot report', mcp('report_finding'), 'deny'],
    [
      'the old bare agent name cannot report',
      mcp('report_finding', { agentId: 'a1', agentType: 'scope' }),
      'deny',
    ],
    ['the main session proposes', mcp('propose_plan'), 'allow'],
    [
      "the session launches a builder's plugin agent",
      {
        toolName: 'Agent',
        input: { subagent_type: 'figma:design-check', prompt: 'x' },
        agentType: undefined,
      },
      'allow',
    ],
    [
      "a builder's plugin agent cannot report",
      mcp('report_finding', { agentId: 'a1', agentType: 'figma:design-check' }),
      'deny',
    ],
  ] as const)('%s', (_name, call, decision) => {
    const verdict = judgeChatCall(call, withPlan());
    expect(verdict.decision).toBe(decision);
    if (call.agentType === 'tendb-engineering')
      expect(verdict).toMatchObject({
        updatedInput: { effortKey: 'e', reviewer: 'engineering' },
      });
  });

  it("launches an agent only on a model the project's account offers", () => {
    const launch = (model?: string) => ({
      toolName: 'Agent',
      input: { subagent_type: 'tendb-code-researcher', prompt: 'x', ...(model && { model }) },
    });
    // Bedrock and the others whose aliases resolve elsewhere offer none.
    const none: ShapeAccess = { ...withPlan(), agentModels: [] };
    expect(judgeChatCall(launch('opus'), none).decision).toBe('deny');
    expect(judgeChatCall(launch(), none).decision).toBe('allow');
    expect(judgeChatCall(launch('opus'), withPlan()).decision).toBe('allow');
  });

  it('lets a reviewer session 10db started report, and call no other 10db tool', () => {
    const reviewer = (name: string) =>
      judgeReviewerCall({ toolName: `mcp__10db__${name}`, toolInput: {} }, withPlan()).decision;
    expect(reviewer('report_finding')).toBe('allow');
    expect(reviewer('propose_plan')).toBe('deny');
    expect(reviewer('write_spec')).toBe('deny');
  });

  it('reads its own plan’s folder and no other plan’s', () => {
    const read = (path: string) =>
      judgeChatCall({ toolName: 'Read', input: { file_path: path } }, withPlan()).decision;
    expect(read(join(planFolder(), 'notes.txt'))).toBe('allow');
    expect(read(join(dir.path, 'shapes', 'shp_other', 'notes.txt'))).toBe('deny');
  });

  it('reads its plan’s folder where the data directory is protected, and nothing else under it', () => {
    mkdirSync(join(dir.path, 'accounts'), { recursive: true });
    writeFileSync(join(dir.path, 'accounts', 'token'), 'x\n');
    const guarded = (): ShapeAccess => ({ ...withPlan(), protectedReads: [dir.path] });
    const read = (path: string) =>
      judgeChatCall({ toolName: 'Read', input: { file_path: path } }, guarded()).decision;
    expect(read(join(planFolder(), 'notes.txt'))).toBe('allow');
    expect(read(join(dir.path, 'accounts', 'token'))).toBe('deny');
    expect(read(join(dir.path, 'shapes', 'shp_other', 'notes.txt'))).toBe('deny');
  });
});
