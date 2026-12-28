import { mintId } from '@10db/contracts';
import type { LaneBrowserSession } from '../src/lane-browser';

/**
 * A loopback lane's browser session whose checkout, temp dir and home are all `copy`, with nothing running
 * in it; `over` is what a test's lane has instead.
 */
export function laneBrowserSession(
  copy: string,
  {
    fileAccess,
    ...over
  }: Partial<Omit<LaneBrowserSession, 'fileAccess'>> & {
    readonly fileAccess?: Partial<LaneBrowserSession['fileAccess']>;
  } = {},
): LaneBrowserSession {
  return {
    sessionId: mintId('Session'),
    projectId: mintId('Project'),
    owner: { kind: 'lane', taskId: mintId('Task'), workstreamId: mintId('Workstream') },
    copy,
    tempDir: copy,
    fileAccess: {
      checkout: copy,
      home: copy,
      protectedReads: [],
      readList: [],
      configDir: copy,
      providerSessionId: null,
      sandboxTemp: { roots: [copy], own: copy },
      ...fileAccess,
    },
    registeredCheckouts: [],
    loopback: true,
    docker: false,
    builderApp: null,
    runtimeApp: null,
    copySignIn: null,
    members: () => [],
    ...over,
  };
}
