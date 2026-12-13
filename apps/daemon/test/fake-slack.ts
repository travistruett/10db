/** A fake Slack over `fetch`: one public channel the bot is not in, and every upload recorded. */
export function fakeSlack() {
  const state = {
    uploads: [] as {
      channel_id: string;
      comment: string;
      files: number;
      names: string[];
      titles: string[];
    }[],
    /** The bytes uploaded under each file name. */
    bytes: new Map<string, Buffer>(),
    posts: [] as { channel: string; text: string }[],
    joins: [] as string[],
    joinError: null as string | null,
    fetch: ((input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      const json = (body: unknown) => Promise.resolve(Response.json(body));
      if (url.hostname === 'files.example') {
        if (init?.body instanceof Uint8Array)
          state.bytes.set(url.pathname.slice(1), Buffer.from(init.body));
        return Promise.resolve(new Response('OK'));
      }
      switch (url.pathname.split('/').pop() ?? '') {
        case 'conversations.list':
          return json({
            ok: true,
            channels: [
              { id: 'C1', name: 'ui', is_private: false, is_member: state.joins.length > 0 },
            ],
          });
        case 'chat.postMessage': {
          const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
            channel: string;
            text: string;
          };
          state.posts.push({ channel: body.channel, text: body.text });
          return json({ ok: true, ts: `${String(state.posts.length)}.000100` });
        }
        case 'conversations.join': {
          if (state.joinError !== null) return json({ ok: false, error: state.joinError });
          state.joins.push('C1');
          return json({ ok: true });
        }
        case 'files.getUploadURLExternal':
          return json({
            ok: true,
            upload_url: `https://files.example/${url.searchParams.get('filename') ?? ''}`,
            file_id: `F-${url.searchParams.get('filename') ?? ''}`,
          });
        case 'files.completeUploadExternal': {
          const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
            channel_id: string;
            initial_comment: string;
            files: { id: string; title: string }[];
          };
          state.uploads.push({
            channel_id: body.channel_id,
            comment: body.initial_comment,
            files: body.files.length,
            names: body.files.map((f) => f.id.replace(/^F-/, '')),
            titles: body.files.map((f) => f.title),
          });
          return json({ ok: true });
        }
        default:
          return json({ ok: false, error: 'unknown_method' });
      }
    }) as typeof fetch,
  };
  return state;
}
