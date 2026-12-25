import { existsSync } from 'node:fs';
import { ChatDto, ProjectDto, SHAPE_FILES_MAX, ShapeFileDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { apiClient } from './api-client';
import { useApiDaemon } from './api-daemon';

const app = useApiDaemon('chat file remove', () => ({ logLevel: 'error' }));

async function newChat() {
  const api = apiClient(app.daemon.url, app.daemon.token);
  const project = await api.post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: app.repo.path,
    gateCommand: 'true',
    workspaceMode: 'shared',
    areas: [{ name: 'api', globs: ['src/api/**'] }],
  });
  return api.post('/chats', ChatDto, { projectId: project.id, model: null, tabPosition: 0 });
}

const send = (method: string, path: string, body?: string) =>
  fetch(`${app.daemon.url}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${app.daemon.token}`,
      'content-type': 'application/json',
    },
    ...(body === undefined ? {} : { body }),
  });

describe('DELETE /chats/:chatId/files/:fileId', () => {
  it('removes an unsent file and frees its place, and keeps one a message carries', async () => {
    const chat = await newChat();
    const files = `/chats/${chat.id}/files`;
    const add = (name: string) => send('POST', `${files}?name=${name}`, `notes in ${name}`);
    const added = async (name: string) => ShapeFileDto.parse(await (await add(name)).json());

    const sent = await added('sent.txt');
    const message = await send(
      'POST',
      `/conversations/${chat.conversationId}/messages`,
      JSON.stringify({ text: 'read this', mentions: [], fileIds: [sent.id] }),
    );
    expect(message.status).toBe(202);

    const left = await added('left-out.txt');
    for (let n = 2; n < SHAPE_FILES_MAX; n += 1) await added(`more-${String(n)}.txt`);
    expect((await add('over.txt')).status).toBe(400);

    expect((await send('DELETE', `${files}/${left.id}`)).status).toBe(204);
    expect(existsSync(left.storedPath)).toBe(false);
    expect((await add('over.txt')).status).toBe(201);

    expect((await send('DELETE', `${files}/${sent.id}`)).status).toBe(409);
    expect(existsSync(sent.storedPath)).toBe(true);
  });
});
