import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CopyWait, EventType } from '@10db/contracts';
import { insertSession, insertWorkstream } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { opened } from '../../test/delivery-worlds';
import { createInboxService } from '../inbox';
import { raiseWaitCard } from './copy-landing-cards';
import { WorktreeChoice } from './cards';
import { attributeFolderEdits } from './folder-edits';
import { createWorktreeCardAnswers } from './index';

let h: DeliveryHarness;
beforeEach(() => {
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
});
afterEach(() => {
  h.close();
});

/** A cancelled run of Your folder whose session logged these tool calls (`[tool, target]`). */
function cancelledRun(title: string, calls: readonly (readonly [string, string])[]) {
  const task = h.addTask(title);
  const ws = h.state.write((ctx) => {
    const run = insertWorkstream(ctx, task.id, {
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    });
    const session = insertSession(ctx, {
      workstreamId: run.id,
      provider: 'claude',
      model: 'sonnet',
      effort: 'medium',
      mode: 'managed',
      mcpTokenHash: `hash-${title}`,
    });
    for (const [name, target] of calls)
      ctx.emit({
        type: EventType.SessionActivity,
        entityType: 'session',
        entityId: session.id,
        data: {
          workstreamId: run.id,
          kind: 'tool',
          summary: `${name} ${target}`,
          tool: { name, target },
          turn: null,
        },
      });
    return run;
  });
  h.settle(ws.id, 'CANCELLED');
  return { task, ws };
}

describe('the files a landing waits on in Your folder', () => {
  it('names the cancelled run that wrote them, and Save and Clear saves and clears only those', async () => {
    h.commit('src/a.ts', 'one\n');
    h.commit('src/b.ts', 'one\n');
    h.commit('src/c.ts', 'one\n');
    h.commit('src/lib.ts', 'export const x = 1;\n');
    h.commit('src/use.ts', "import { x } from './lib';\nexport const y = x;\n");
    h.commit('.gitignore', 'dist/\n');
    const folder = h.project.repoPath;
    // c.ts is changed only in the index (staged, then put back on disk), and dist/x.js is ignored: the
    // landing can wait on either, and Save and Clear neither saves nor clears them.
    writeFileSync(join(folder, 'src/c.ts'), 'staged\n');
    h.git$('add', 'src/c.ts');
    writeFileSync(join(folder, 'src/c.ts'), 'one\n');
    mkdirSync(join(folder, 'dist'));
    writeFileSync(join(folder, 'dist/x.js'), 'ignored\n');
    // a.ts is edited and n.ts is new, both by the cancelled run; b.ts is edited by someone and is not listed.
    writeFileSync(join(folder, 'src/a.ts'), 'edited by the run\n');
    writeFileSync(join(folder, 'n.ts'), 'new by the run\n');
    writeFileSync(join(folder, 'src/b.ts'), 'edited by the builder\n');
    writeFileSync(join(folder, 'x.ts'), 'unattributed\n');
    // lib.ts is listed; use.ts imports it and was edited with it, but is not listed: clearing lib.ts alone
    // would leave use.ts using what is no longer there.
    writeFileSync(join(folder, 'src/lib.ts'), 'export const x = 2;\nexport const z = 3;\n');
    writeFileSync(join(folder, 'src/use.ts'), "import { z } from './lib';\nexport const y = z;\n");
    const { task, ws } = cancelledRun('Cut ingest', [
      ['Edit', join(folder, 'src/lib.ts')],
      ['Edit', join(folder, 'src/a.ts')],
      ['Write', join(folder, 'n.ts')],
      ['Read', join(folder, 'x.ts')],
      ['Write', '/elsewhere/other.ts'],
    ]);
    const { batch } = await opened(h);

    const listed = ['dist/x.js', 'n.ts', 'src/a.ts', 'src/c.ts', 'src/lib.ts', 'x.ts'];
    const edits = attributeFolderEdits(h.store.db, h.project, listed);
    expect(edits.runs.map((r) => [r.workstreamId, r.paths])).toEqual([
      [ws.id, ['n.ts', 'src/a.ts', 'src/lib.ts']],
    ]);
    expect(edits.others).toEqual(['dist/x.js', 'src/c.ts', 'x.ts']);

    raiseWaitCard(h.inbox, batch, CopyWait.EditsInTheWay, listed, edits);
    const card = h.only(h.cards());
    expect(card.body).toContain('uncommitted changes');
    expect(card.body).not.toContain('changes of yours');
    expect(card.body).toContain(`"Cut ingest" (run ${ws.id}, task ${task.id})`);
    expect(card.body).toContain('now cancelled');
    expect(card.options.map((o) => o.label)).toEqual([WorktreeChoice.SaveAndClear]);

    const inbox = createInboxService({
      state: h.state,
      onParkedAnswer: () => undefined,
      onFlagAnswer: createWorktreeCardAnswers(h.ctx, {
        starter: h.starter,
        abandon: (id) => h.shipper.abandon(id),
      }),
    });
    inbox.answer(card.id, { choice: WorktreeChoice.SaveAndClear });
    await h.jobs.idle();

    // The listed files are as HEAD has them, and the new one is gone.
    expect(readFileSync(join(folder, 'src/a.ts'), 'utf8')).toBe('one\n');
    expect(existsSync(join(folder, 'n.ts'))).toBe(false);
    expect(existsSync(join(folder, 'x.ts'))).toBe(false);
    // A file off the list that goes with none of them is untouched.
    expect(readFileSync(join(folder, 'src/b.ts'), 'utf8')).toBe('edited by the builder\n');
    // One that imports a listed file is cleared with it, so the folder is not half reset.
    expect(readFileSync(join(folder, 'src/lib.ts'), 'utf8')).toBe('export const x = 1;\n');
    expect(readFileSync(join(folder, 'src/use.ts'), 'utf8')).toBe(
      "import { x } from './lib';\nexport const y = x;\n",
    );
    // What was cleared is saved, byte for byte.
    const [stamp] = readdirSync(join(h.keptRoot, `landing-${batch.id}`));
    const saved = join(h.keptRoot, `landing-${batch.id}`, stamp ?? '');
    expect(readFileSync(join(saved, 'src/a.ts'), 'utf8')).toBe('edited by the run\n');
    expect(readFileSync(join(saved, 'n.ts'), 'utf8')).toBe('new by the run\n');
    expect(readFileSync(join(saved, 'x.ts'), 'utf8')).toBe('unattributed\n');
    expect(existsSync(join(saved, 'src/b.ts'))).toBe(false);
    expect(readFileSync(join(saved, 'src/lib.ts'), 'utf8')).toBe(
      'export const x = 2;\nexport const z = 3;\n',
    );
    expect(readFileSync(join(saved, 'src/use.ts'), 'utf8')).toBe(
      "import { z } from './lib';\nexport const y = z;\n",
    );
    // The ignored file and the staged-only one are still there, and the notice names each with what blocks.
    expect(readFileSync(join(folder, 'dist/x.js'), 'utf8')).toBe('ignored\n');
    const notice = h.notices().find((n) => n.key === `folder-cleared:${batch.id}`);
    expect(notice?.tone).toBe('warning');
    expect(notice?.line).toContain('Cleared 5 files');
    expect(notice?.body).toContain('they use or are used by a file above');
    expect(notice?.body).toContain('- src/use.ts (goes with src/lib.ts)');
    expect(notice?.body).not.toContain('src/b.ts');
    expect(notice?.body).toContain('- dist/x.js');
    expect(notice?.body).toContain('- src/c.ts');
    expect(notice?.body).toContain('only once nothing is left above');
    expect(notice?.body).not.toContain('The landing goes on by itself.');
  });
});
