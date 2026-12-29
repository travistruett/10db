import { createPermissionBroker } from '../src/inbox';
import { silentLogger } from '../src/log';
import { EMPTY_SETUP, type FileAccessContext } from '../src/sandbox';
import type { ShapePrepareInput, ShapePrepared } from '../src/shape';
import type { ChatWorld } from './chat-world';
import { NO_GIT } from './fixtures';

/** The file access a broker that reads no real checkout needs. */
const FILE_ACCESS: FileAccessContext = {
  checkout: '/repo',
  home: '/home',
  protectedReads: [],
  readList: [],
  systemDocRoots: [],
  configDir: '/home/.claude',
  providerSessionId: null,
  sandboxTemp: { roots: ['/tmp/10db'], own: '/tmp/10db/own' },
};

/** A chat session with the real permission broker and no sandbox, so what it asks reaches the builder of `world`. */
export const brokerPrepare =
  (world: () => Pick<ChatWorld, 'state' | 'inbox'>) =>
  (input: ShapePrepareInput): Promise<ShapePrepared> => {
    const w = world();
    const broker = createPermissionBroker(
      { state: w.state, inbox: w.inbox, git: NO_GIT, logger: silentLogger },
      {
        projectId: input.projectId,
        workstreamId: null,
        conversationId: input.conversationId,
        chat: true,
        sessionId: input.sessionId,
        observer: input.observer,
        signal: input.signal,
        sandbox: {
          fileAccess: FILE_ACCESS,
          hazards: [],
          commandsAsk: true,
          hostsWait: true,
          ...(input.unsandboxedAsk === undefined
            ? {}
            : { unsandboxed: { agent: input.harness, ...input.unsandboxedAsk } }),
        },
      },
    );
    return Promise.resolve({
      sandbox: null,
      openReads: null,
      projectMcpServers: {},
      yourMcpServers: {},
      note: null,
      credentialsExpireAt: null,
      instructions: null,
      setup: EMPTY_SETUP,
      canUseTool: broker,
      trackProcesses: () => undefined,
      markOwn: () => undefined,
      endJobs: () => Promise.resolve(),
      release: () => Promise.resolve(),
    });
  };
