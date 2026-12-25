import { existsSync } from 'node:fs';
import { ChatDto, ProjectDto, SHAPE_FILES_MAX, ShapeFileDto } from '@10db/contracts';
import { getFile } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { createTempRepo, tempDir } from './fixtures';

let data: { path: string; cleanup(): void };
let repo: { path: string; cleanup(): void };
let daemon: RunningDaemon;
beforeEach(async () => {
  data = tempDir('chat file remove');
  repo = createTempRepo();
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'error',
    caffeinate: () => null,
    watch: false,
    tickMs: 3_600_000,
  });
});
afterEach(async () => {
  await daemon.stop();
  repo.cleanup();
  data.cleanup();
});

async function newChat() {
  const api = apiClient(daemon.url, daemon.token);
  const project = await api.post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: repo.path,
    gateCommand: 'true',
    workspaceMode: 'shared',
    areas: [{ name: 'api', globs: ['src/api/**'] }],
  });
  return api.post('/chats', ChatDto, { projectId: project.id, model: null, tabPosition: 0 });
}

const send = (method: string, path: string, body?: string) =>
  fetch(`${daemon.url}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${daemon.token}`,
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
    const storedAt = (file: ShapeFileDto) => getFile(daemon.state.db, file.id).storedPath;
    const leftPath = storedAt(left);
    const sentPath = storedAt(sent);

    expect((await send('DELETE', `${files}/${left.id}`)).status).toBe(204);
    expect(existsSync(leftPath)).toBe(false);
    expect((await add('over.txt')).status).toBe(201);

    expect((await send('DELETE', `${files}/${sent.id}`)).status).toBe(409);
    expect(existsSync(sentPath)).toBe(true);
  });
});
