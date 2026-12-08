import {
  TaskAttachmentDto,
  TaskLinkDto,
  type TaskAttachmentId,
  type TaskId,
  type TaskLinkId,
} from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { readJson, type DaemonClient } from './client';
import { dataUrlOf } from './data-url';
import { useDaemon } from './provider';

// A task's attached files and linked paths: the drawer's Attachments section, and the uploads every
// surface that attaches to a task sends through.

export const attachmentKeys = {
  all: ['task-attachments'],
  of: (taskId: TaskId) => ['task-attachments', taskId, 'files'] as const,
  links: (taskId: TaskId) => ['task-attachments', taskId, 'links'] as const,
} as const;

/** A task's attached files, oldest first. */
export function useTaskAttachments(taskId: TaskId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: attachmentKeys.of(taskId),
    queryFn: async () =>
      readJson(
        await client.tasks[':taskId'].attachments.$get({ param: { taskId } }),
        z.array(TaskAttachmentDto),
      ),
  });
}

/** A task's linked files and folders, each with what is at its path now. */
export function useTaskLinks(taskId: TaskId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: attachmentKeys.links(taskId),
    queryFn: async () =>
      readJson(
        await client.tasks[':taskId'].links.$get({ param: { taskId } }),
        z.array(TaskLinkDto),
      ),
  });
}

/**
 * A fetch that reports how much of its body has gone, which the page's own fetch can't. The body leaves
 * as it is (a File streams from disk), never read into the window.
 */
function reportingFetch(report: (fraction: number) => void, signal: AbortSignal): typeof fetch {
  return (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open(init?.method ?? 'GET', input instanceof Request ? input.url : input.toString());
      new Headers(init?.headers).forEach((value, name) => {
        request.setRequestHeader(name, value);
      });
      request.responseType = 'text';
      request.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) report(event.loaded / event.total);
      };
      request.onload = () => {
        resolve(
          new Response(request.status === 204 ? null : request.responseText, {
            status: request.status,
            headers: { 'content-type': request.getResponseHeader('content-type') ?? '' },
          }),
        );
      };
      request.onerror = () => {
        reject(new Error('The file could not be sent: the connection dropped'));
      };
      request.onabort = () => {
        reject(new Error('The file was not sent'));
      };
      signal.addEventListener('abort', () => {
        request.abort();
      });
      // The typed client hands the body it was given: a File, sent as it is.
      request.send(init?.body instanceof Blob ? init.body : null);
    });
}

/**
 * Sends one file to a task, reporting how far it is. A connection with a fetch of its own (the phone's)
 * sends through it, with no progress to report. The daemon's refusal comes back as its words.
 */
export async function sendTaskAttachment(
  daemon: { readonly client: DaemonClient; readonly ownFetch: boolean },
  taskId: TaskId,
  file: File,
  report: (fraction: number) => void,
  signal: AbortSignal,
): Promise<TaskAttachmentDto> {
  return readJson(
    await daemon.client.tasks[':taskId'].attachments.$post(
      { param: { taskId }, query: { name: file.name } },
      {
        headers: { 'content-type': 'application/octet-stream' },
        init: { body: file, signal },
        ...(daemon.ownFetch ? {} : { fetch: reportingFetch(report, signal) }),
      },
    ),
    TaskAttachmentDto,
  );
}

/** The send a surface's attach adapter makes for one task, and what to read again when a file lands. */
export function useSendTaskAttachment() {
  const { client, connection } = useDaemon();
  const queryClient = useQueryClient();
  return {
    send: (taskId: TaskId, file: File, report: (fraction: number) => void, signal: AbortSignal) =>
      sendTaskAttachment(
        { client, ownFetch: connection.fetch !== undefined },
        taskId,
        file,
        report,
        signal,
      ),
    landed: (taskId: TaskId) =>
      queryClient.invalidateQueries({ queryKey: attachmentKeys.of(taskId) }),
  };
}

/** Takes a file off a task. */
export function useRemoveTaskAttachment(taskId: TaskId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (attachmentId: TaskAttachmentId) => {
      await readJson(
        await client.tasks[':taskId'].attachments[':attachmentId'].$delete({
          param: { taskId, attachmentId },
        }),
        z.null(),
      );
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: attachmentKeys.all }),
  });
}

/** Opens an attached file on the Mac, in the app macOS picks for it. */
export function useOpenTaskAttachment(taskId: TaskId) {
  const { client } = useDaemon();
  return useMutation({
    mutationFn: async (attachmentId: TaskAttachmentId) => {
      await readJson(
        await client.tasks[':taskId'].attachments[':attachmentId'].open.$post({
          param: { taskId, attachmentId },
        }),
        z.null(),
      );
    },
  });
}

/**
 * An attached picture's or PDF's thumbnail as a data URL, null when the daemon could make none. It is made
 * once and never changes, so it is read once.
 */
export function useAttachmentThumbnail(
  taskId: TaskId,
  attachmentId: TaskAttachmentId,
  enabled: boolean,
) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['task-attachment-thumbnails', attachmentId] as const,
    queryFn: async (): Promise<string | null> => {
      const res: Response = await client.tasks[':taskId'].attachments[
        ':attachmentId'
      ].thumbnail.$get({ param: { taskId, attachmentId } });
      return res.ok ? dataUrlOf(await res.blob()) : null;
    },
    enabled,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  });
}

/** Links a file or folder in the builder's home to a task; the daemon's refusal comes back as its words. */
export function useAddTaskLink(taskId: TaskId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (path: string) =>
      readJson(
        await client.tasks[':taskId'].links.$post({ param: { taskId }, json: { path } }),
        TaskLinkDto,
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: attachmentKeys.all }),
  });
}

/** Takes a link off a task. */
export function useRemoveTaskLink(taskId: TaskId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (linkId: TaskLinkId) => {
      await readJson(
        await client.tasks[':taskId'].links[':linkId'].$delete({ param: { taskId, linkId } }),
        z.null(),
      );
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: attachmentKeys.all }),
  });
}
