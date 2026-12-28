import type { ConversationId, ProjectId, SessionId, TaskId, WorkstreamId } from '@10db/contracts';
import type { BuilderApp } from './builder-app';
import type { RuntimeApp } from './runtime-app';
import type { LaneCopySite } from '../pictures';
import type { FileAccessContext, ProcessMember } from '../sandbox';

/** Whose browser it is, which is where its pictures are kept: a lane's on its task, a chat's in its thread. */
export type BrowserOwner =
  | { readonly kind: 'lane'; readonly taskId: TaskId; readonly workstreamId: WorkstreamId }
  | {
      readonly kind: 'chat';
      readonly conversationId: ConversationId;
      /** Where the conversation's pictures are kept, under the data directory. */
      readonly picturesDir: string;
    };

/** What a session lends its browser, built from the session's sandbox. */
export interface LaneBrowserSession {
  readonly sessionId: SessionId;
  readonly projectId: ProjectId;
  readonly owner: BrowserOwner;
  /** Real paths: the session's checkout and its own temp dir. */
  readonly copy: string;
  readonly tempDir: string;
  /** What `browser_upload` reads files under; null takes no uploads, as a Full access chat's does. */
  readonly fileAccess: FileAccessContext | null;
  /** Every project's checkout, real paths: a compose dir inside one owns nothing. */
  readonly registeredCheckouts: readonly string[];
  readonly loopback: boolean;
  /**
   * Any server on this Mac's loopback, whoever started it: a chat the builder gave Full access, which runs
   * no sandbox and so names no process of its own. 10db's own port and browser proxies stay refused.
   */
  readonly anyLoopback?: boolean;
  readonly docker: boolean;
  /** A QA step in the builder's folder: their running app, fixed at session start; null otherwise. */
  readonly builderApp: BuilderApp | null;
  /** A QA step in a copy: the app 10db's runtime holds for it, fixed at session start; null otherwise. */
  readonly runtimeApp: RuntimeApp | null;
  /**
   * A QA step in a copy, in no pass, whose app the runtime holds: the copy its browser signs in to with
   * the copy's saved dev login, and while signed in reaches only that app; null otherwise.
   */
  readonly copySignIn: LaneCopySite | null;
  /** The session's process ledger as it reads now. */
  members(): readonly ProcessMember[];
}
