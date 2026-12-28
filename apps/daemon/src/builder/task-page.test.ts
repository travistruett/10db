import { BoardStatus, TaskId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { pageOfTasks, type ListedTask } from './task-page';

const task = (n: number, title: string): ListedTask => ({
  id: TaskId.parse(`tsk_01a2bdb9-f48f-7302-96cf-${String(n).padStart(12, '0')}`),
  title,
  why: 'A session is slower than it should be on the Board.',
  description: 'Seen in a chat. '.repeat(40),
  acceptanceCriteria: ['The list of tasks a chat reads is short'],
  areas: ['sessions'],
  dependsOn: [],
  boardStatus: BoardStatus.Ready,
});

describe('pageOfTasks', () => {
  const tasks = [
    ...Array.from({ length: 400 }, (_, n) => task(n, `Polish the drawer, part ${String(n)}`)),
    task(400, 'Make the task list short enough for a chat to read'),
  ];

  it('finds a task among hundreds by words of its title, on a page a tool result holds', () => {
    const first = pageOfTasks(tasks, { page: 1, pageSize: 25 });
    expect(first).toMatchObject({ total: 401, page: 1, pageSize: 25 });
    expect(first.tasks).toHaveLength(25);
    expect(JSON.stringify(pageOfTasks(tasks, { page: 1, pageSize: 100 })).length).toBeLessThan(
      25_000,
    );
    expect(pageOfTasks(tasks, { page: 17, pageSize: 25 }).tasks).toHaveLength(1);

    const found = pageOfTasks(tasks, { q: 'shorter lists for chats', page: 1, pageSize: 25 });
    expect(found.tasks[0]?.title).toBe('Make the task list short enough for a chat to read');
    expect(pageOfTasks(tasks, { q: 'kubernetes', page: 1, pageSize: 25 }).total).toBe(0);
  });
});
