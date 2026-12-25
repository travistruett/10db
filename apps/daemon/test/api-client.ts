import { ANSWERER_HEADER, Answerer, ProjectDto, TaskDto } from '@10db/contracts';
import type { z } from 'zod';

/**
 * A typed fetch wrapper for tests: its verbs parse every response with the schema given and throw on a
 * status of 400 or more, and `send` answers the status and body without throwing.
 */
export function apiClient(url: string, token: string) {
  const request = (
    method: string,
    path: string,
    body?: unknown,
    headers?: Readonly<Record<string, string>>,
  ) =>
    fetch(`${url}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        [ANSWERER_HEADER]: Answerer.Builder,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  /** The status and JSON body of a response, a refusal included. */
  async function send(
    method: string,
    path: string,
    body?: unknown,
    headers?: Readonly<Record<string, string>>,
  ) {
    const res = await request(method, path, body, headers);
    const json: unknown = await res.json();
    return { status: res.status, body: json };
  }
  async function call<S extends z.ZodType>(
    method: string,
    path: string,
    schema: S,
    body?: unknown,
  ): Promise<z.output<S>> {
    const res = await request(method, path, body);
    const text = await res.text();
    if (res.status >= 400) throw new Error(`${method} ${path} -> ${String(res.status)}: ${text}`);
    return schema.parse(JSON.parse(text));
  }
  return {
    send,
    get: <S extends z.ZodType>(path: string, schema: S) => call('GET', path, schema),
    post: <S extends z.ZodType>(path: string, schema: S, body?: unknown) =>
      call('POST', path, schema, body ?? {}),
    put: <S extends z.ZodType>(path: string, schema: S, body?: unknown) =>
      call('PUT', path, schema, body ?? {}),
    patch: <S extends z.ZodType>(path: string, schema: S, body?: unknown) =>
      call('PATCH', path, schema, body ?? {}),
  };
}

/** A shared-folder project over `repoPath` with one `src` area, made through the API. */
export function seedProject(api: ReturnType<typeof apiClient>, repoPath: string) {
  return api.post('/projects', ProjectDto, {
    name: 'demo',
    repoPath,
    gateCommand: 'true',
    workspaceMode: 'shared',
    areas: [{ name: 'src', globs: ['src/**'] }],
  });
}

/** A task in the `src` area of a `seedProject` project, made through the API. */
export function seedTask(api: ReturnType<typeof apiClient>, projectId: string, title: string) {
  return api.post(`/projects/${projectId}/tasks`, TaskDto, {
    title,
    acceptanceCriteria: ['x'],
    areas: ['src'],
    dependsOn: [],
  });
}
