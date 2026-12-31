import { randomBytes } from 'node:crypto';
import {
  ConflictError,
  DomainError,
  ReviewLinkState,
  ReviewRoadFailure,
  ReviewRoadWarning,
  ReviewRouterState,
  ReviewTunnelState,
  UpstreamError,
  type ConnectReviewRouterBody,
  type CreateInstallAnswer,
  type ReviewInstallId,
  type ReviewRoadTestDto,
  type ReviewRouterBuildDto,
  type ReviewRouterStatusDto,
  type RouterBuild,
  type RouterCheckAnswer,
  errorText,
} from '@10db/contracts';
import { listUnendedReviewLinks } from '@10db/db';
import { pause, type Clock, type Timer } from '../clock';
import {
  KeychainLabel,
  REVIEW_CONTROL_TOKEN_ACCOUNT,
  REVIEW_DOOR_KEY_ACCOUNT,
  REVIEW_TUNNEL_TOKEN_ACCOUNT,
  type Keychain,
} from '../environment';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import type { Tunnel } from '../review-tunnel';
import {
  createControlClient,
  RouterCpuLimitError,
  RouterRefusedError,
  RouterTokenMismatchError,
  type ControlClient,
} from './control-client';
import { createRoadWatch, PRESSED_TEST_WAIT_MS, RoadWait } from './road-wait';
import { createRouterSettings, type RouterSettingsValue } from './router-settings';
import { routerIsOlder, shippedRouterBuild } from './shipped-router';

export interface ConnectOptions {
  /** The setup key was put on the router seconds ago, so a refusal of it is tried again for a minute. */
  readonly keyJustSet: boolean;
  /** Ends that wait; a call under way finishes. */
  readonly signal?: AbortSignal;
}

/** What Connect, Test and Disconnect do for the 10db window (`/review-router`). */
export interface RouterConnection {
  status(): ReviewRouterStatusDto;
  /** Asks the router what it was built from; a router that can't be asked is no refusal, only unknown. */
  build(): Promise<ReviewRouterBuildDto>;
  /** Why Connect would be refused now: connected already, links that have not ended, or busy; null when it wouldn't. */
  connectRefusal(): ConflictError | null;
  // RouterRefusedError → 409
  connect(body: ConnectReviewRouterBody, options?: ConnectOptions): Promise<ReviewRouterStatusDto>;
  /** `freshWaitMs` is how long a new tunnel's name may answer 522: a minute unless the caller can wait longer. */
  test(freshWaitMs?: number): Promise<ReviewRoadTestDto>;
  disconnect(): Promise<ReviewRouterStatusDto>;
  /** True from the start of a Disconnect to its end; a link's Create is refused meanwhile. */
  disconnecting(): boolean;
}

/** Between two checks: a tunnel that fails fast costs twenty probes, not two hundred. */
const PROBE_GAP_MS = 1_000;
/** How long a setup key that was just put on the router may take to reach every copy of it. */
const KEY_WAIT_MS = 60_000;
const KEY_GAP_MS = 2_000;
/** How long Disconnect waits for the mailbox's last pull. */
const MAIL_WAIT_MS = 10_000;
/** How long Disconnect waits for the road to stop once the links have let go of it. */
const IDLE_WAIT_MS = 10_000;
/** A signature is good for 60 s of skew, so half of it is worth a warning. */
const SKEW_WARNING_SECONDS = 30;
const SECRET_ACCOUNTS = [
  REVIEW_CONTROL_TOKEN_ACCOUNT,
  REVIEW_TUNNEL_TOKEN_ACCOUNT,
  REVIEW_DOOR_KEY_ACCOUNT,
] as const;

/** The policy the Worker's token lacks, in the words of Cloudflare's token page; null when none. */
function missingPolicyOf(token: RouterCheckAnswer['token']): string | null {
  const missing = [
    ...(token.tunnels ? [] : ['Cloudflare Tunnel Write (an account policy)']),
    ...(token.dns ? [] : ['DNS Write (a zone policy)']),
  ];
  return missing.length === 0 ? null : missing.join(' and ');
}

/**
 * This Mac's connection to its review router: Connect makes the install and keeps its three secrets in
 * the Keychain, Test holds the road and asks the router for one signed `hello`, Disconnect undoes both.
 * They run one at a time. Nothing is read or removed at start: the Keychain items are shared by every
 * daemon on the same service (dev daemons share theirs with each other, never with the installed app), and
 * the `review.*` settings are one data dir's.
 */
export function createRouterConnection(deps: {
  state: StateStore;
  keychain: Keychain;
  tunnel: Tunnel;
  /** The door's socket, which the router's one ingress rule names. */
  doorSocket: string;
  clock: Clock;
  logger: Logger;
  client?: ControlClient;
  /** The mailbox's pull, run once before Disconnect takes the install away. */
  pullMail?: () => Promise<void>;
  /** Ends every link on the Mac, telling the router nothing (`ReviewLinks.endAll`). */
  endLinks?: () => Promise<void>;
  /** The router this 10db was built with. */
  shippedBuild?: () => Promise<RouterBuild>;
}): RouterConnection {
  const settings = createRouterSettings(deps.state);
  const client = deps.client ?? createControlClient({ keychain: deps.keychain });
  const shippedBuild = deps.shippedBuild ?? shippedRouterBuild;
  const log = deps.logger;
  let busy = false;
  let disconnecting = false;
  let lastTest: ReviewRoadTestDto | null = null;
  /** Why the last Connect, Test or Disconnect fell short, with what to do next. */
  let problem: string | null = null;

  const busyRefusal = (): ConflictError =>
    new ConflictError(
      'Busy: Connect, Test or Disconnect is already running. Try again when it finishes.',
    );

  async function oneAtATime<T>(run: () => Promise<T>): Promise<T> {
    if (busy) throw busyRefusal();
    busy = true;
    try {
      return await run();
    } finally {
      busy = false;
    }
  }

  function status(): ReviewRouterStatusDto {
    const current = settings.read();
    const road = deps.tunnel.status();
    return {
      state: current === null ? ReviewRouterState.NotConnected : ReviewRouterState.Connected,
      address: current?.address ?? null,
      install: current?.install ?? null,
      domain: current?.domain ?? null,
      tunnel: road.state,
      refusal: road.refusal ?? problem,
      lastTest,
    };
  }

  async function build(): Promise<ReviewRouterBuildDto> {
    const current = settings.read();
    if (current === null) return { older: null };
    try {
      const [deployed, shipped] = await Promise.all([
        client.build(current.address, current.install),
        shippedBuild(),
      ]);
      return { older: routerIsOlder(deployed, shipped) };
    } catch (error) {
      log.warn({ err: error }, "the review router's build could not be compared");
      return { older: null };
    }
  }

  /** Removes each item, carrying on past a failure; the failures' words. */
  function removeSecrets(accounts: readonly string[]): string[] {
    const failures: string[] = [];
    for (const account of accounts) {
      try {
        deps.keychain.remove(account);
      } catch (error) {
        failures.push(errorText(error));
      }
    }
    return failures;
  }

  /** After `POST /installs` answered: the secrets, the door key at the router, the settings. */
  async function finish(address: string, made: CreateInstallAnswer): Promise<void> {
    const doorKey = randomBytes(32).toString('base64');
    const written: string[] = [];
    try {
      const secrets: readonly (readonly [string, string, KeychainLabel])[] = [
        [REVIEW_CONTROL_TOKEN_ACCOUNT, made.controlToken, KeychainLabel.ReviewControlToken],
        [REVIEW_TUNNEL_TOKEN_ACCOUNT, made.tunnel.token, KeychainLabel.ReviewTunnelToken],
        [REVIEW_DOOR_KEY_ACCOUNT, doorKey, KeychainLabel.ReviewDoorKey],
      ];
      for (const [account, secret, label] of secrets) {
        written.push(account);
        deps.keychain.write(account, secret, label);
      }
      await client.putDoorKey(address, made.install, doorKey);
      settings.save({
        address,
        install: made.install,
        domain: made.domain,
        tunnelHostname: made.tunnel.hostname,
      });
    } catch (error) {
      let left: string | null = null;
      try {
        await client.deleteInstall(address, made.install, made.controlToken);
      } catch (undo) {
        left = `The install ${made.install} and its tunnel ${made.tunnel.hostname} are still at the router (${errorText(undo)}); the setup guide says how to delete them by hand.`;
      }
      const failures = removeSecrets(written);
      const message = [
        `Connect stopped: ${errorText(error)}`,
        ...(left === null ? [] : [left]),
        ...failures.map((failure) => `A Keychain item stayed: ${failure}`),
      ].join(' ');
      log.warn({ install: made.install, left: left !== null }, 'review router connect undone');
      if (left === null && failures.length === 0 && error instanceof DomainError) throw error;
      throw error instanceof DomainError
        ? new DomainError(error.code, message)
        : new UpstreamError(message);
    }
  }

  function stateRefusal(): ConflictError | null {
    if (settings.read() !== null)
      return new ConflictError('This Mac is connected to a router already. Disconnect first.');
    // A link left from an earlier router would be served under this one's names.
    if (listUnendedReviewLinks(deps.state.db).some((l) => l.state !== ReviewLinkState.Failed))
      return new ConflictError(
        'This Mac still has review links that have not ended. Revoke them, then connect.',
      );
    return null;
  }

  /** `POST /installs`. A 401 is the setup key's; one just put on the router is tried again until it has spread. */
  async function makeInstall(
    body: ConnectReviewRouterBody,
    options: ConnectOptions | undefined,
  ): Promise<CreateInstallAnswer> {
    const until = deps.clock.now().getTime() + KEY_WAIT_MS;
    for (;;) {
      try {
        return await client.createInstall(body.address, body.setupKey, deps.doorSocket);
      } catch (error) {
        if (!(error instanceof RouterRefusedError && error.status === 401)) throw error;
        if (options?.keyJustSet !== true)
          throw new RouterRefusedError(
            401,
            "The router refused the setup key. Copy it again from the deploy's output.",
          );
        // An abort ends the wait too, so nothing more is sent once the daemon is stopping.
        if (
          deps.clock.now().getTime() >= until ||
          !(await pause(deps.clock, KEY_GAP_MS, options.signal))
        )
          throw new RouterRefusedError(
            401,
            "Your link service hasn't picked up its new key yet. Wait a minute, then connect again.",
          );
      }
    }
  }

  async function connect(
    body: ConnectReviewRouterBody,
    options?: ConnectOptions,
  ): Promise<ReviewRouterStatusDto> {
    const refused = stateRefusal();
    if (refused !== null) throw refused;
    problem = null;
    lastTest = null;
    try {
      // Refused before anything is fetched, sent or stored.
      await client.checkAddress(body.address);
      // Before anything is made at Cloudflare, so a failed download or checksum leaves nothing behind.
      try {
        await deps.tunnel.prepare();
      } catch (error) {
        throw new UpstreamError(`10db couldn't get cloudflared ready: ${errorText(error)}`);
      }
      const made = await makeInstall(body, options);
      await finish(body.address, made);
      log.info({ install: made.install }, 'this Mac is connected to its review router');
    } catch (error) {
      problem = errorText(error);
      throw error;
    }
    return status();
  }

  function result(
    failure: ReviewRoadFailure | null,
    answer: RouterCheckAnswer | null,
  ): ReviewRoadTestDto {
    const skew =
      answer?.doorTime === null || answer === null ? null : answer.routerTime - answer.doorTime;
    const missingPolicy =
      failure === null && answer !== null ? missingPolicyOf(answer.token) : null;
    const warnings: ReviewRoadWarning[] =
      failure !== null || answer === null
        ? []
        : [
            ...(skew !== null && Math.abs(skew) > SKEW_WARNING_SECONDS
              ? [ReviewRoadWarning.ClockSkew]
              : []),
            ...(answer.token.seesWorkers === true ? [ReviewRoadWarning.WideToken] : []),
            ...(missingPolicy === null ? [] : [ReviewRoadWarning.TokenPolicy]),
          ];
    return {
      failure,
      clockSkewSeconds: skew,
      warnings,
      missingPolicy,
    };
  }

  /** Calls `POST /check` until it is ok or the road's wait is over; only the first hashes a password. */
  async function probe(
    address: string,
    install: ReviewInstallId,
    freshWaitMs: number,
  ): Promise<ReviewRoadTestDto> {
    const watch = createRoadWatch(deps.clock.now().getTime(), freshWaitMs);
    let first = true;
    for (;;) {
      let last: RouterCheckAnswer;
      try {
        last = await client.check(address, install, first);
      } catch (error) {
        if (error instanceof RouterTokenMismatchError) {
          problem = error.message;
          return result(ReviewRoadFailure.Unauthorized, null);
        }
        if (error instanceof RouterCpuLimitError && first)
          return result(ReviewRoadFailure.CpuLimit, null);
        if (error instanceof RouterRefusedError && error.status === 401)
          return result(ReviewRoadFailure.Unauthorized, null);
        log.warn({ err: error }, 'the review router check failed');
        return result(ReviewRoadFailure.RouterUnreachable, null);
      }
      first = false;
      if (last.ok) return result(null, last);
      // The router counts only the door's own 401 as a refused signature.
      if (last.status === 401) return result(ReviewRoadFailure.DoorRefused, last);
      switch (watch.after(last.status ?? null, deps.clock.now().getTime())) {
        case RoadWait.GoOn:
          break;
        case RoadWait.Down:
          return result(ReviewRoadFailure.TunnelDown, last);
        case RoadWait.NotReached:
          return result(ReviewRoadFailure.TunnelNotReached, last);
      }
      await pause(deps.clock, PROBE_GAP_MS, undefined);
    }
  }

  async function test(freshWaitMs: number): Promise<ReviewRoadTestDto> {
    const current = settings.read();
    if (current === null) throw new ConflictError('Connect this Mac to a router first.');
    problem = null;
    const release = deps.tunnel.hold();
    let tested: ReviewRoadTestDto;
    try {
      tested = await probe(current.address, current.install, freshWaitMs);
      if (tested.failure === ReviewRoadFailure.TunnelNotReached) {
        problem =
          "Cloudflare hasn't reached the new tunnel yet: its name still answers 522. This usually settles within five minutes of Connect; Test again.";
      } else if (tested.failure === ReviewRoadFailure.TunnelDown) {
        const road = deps.tunnel.status();
        problem =
          road.refusal ??
          (road.state === ReviewTunnelState.Running
            ? 'The tunnel runs, but the router got no answer through it in 20 s.'
            : `The tunnel was still ${road.state} after 20 s.`);
      }
    } finally {
      release();
    }
    lastTest = tested;
    return tested;
  }

  /** The notes the router still holds, pulled once; Disconnect waits for it at most 10 s. */
  async function lastPull(): Promise<void> {
    if (deps.pullMail === undefined) return;
    await within(
      deps.pullMail().catch((error: unknown) => {
        log.warn({ err: error }, 'review mail not pulled before disconnect');
      }),
      MAIL_WAIT_MS,
    );
  }

  /** `work`, waited for at most `ms` on the clock. */
  async function within(work: Promise<void>, ms: number): Promise<void> {
    const wait: { timer?: Timer } = {};
    const waited = new Promise<void>((resolve) => {
      wait.timer = deps.clock.setTimeout(resolve, ms);
    });
    try {
      await Promise.race([work, waited]);
    } finally {
      wait.timer?.cancel();
    }
  }

  /** Every link ended on the Mac; a failure is logged, and the next step goes on. */
  async function endLinks(): Promise<void> {
    await deps.endLinks?.().catch((error: unknown) => {
      log.warn({ err: error }, 'the review links were not all ended before disconnect');
    });
  }

  async function disconnect(): Promise<ReviewRouterStatusDto> {
    const current = settings.read();
    if (current === null) return status();
    disconnecting = true;
    try {
      return await disconnectSteps(current);
    } finally {
      disconnecting = false;
    }
  }

  async function disconnectSteps(current: RouterSettingsValue): Promise<ReviewRouterStatusDto> {
    await lastPull();
    await endLinks();
    // The road stops before its tunnel is deleted: Test runs one at a time with this, and the links let go.
    await within(deps.tunnel.idle(), IDLE_WAIT_MS);
    let left: string | null = null;
    try {
      await client.deleteInstall(current.address, current.install);
    } catch (error) {
      if (error instanceof RouterTokenMismatchError) {
        // The Keychain's items are the other 10db's now: its install and its secrets are left as they are.
        settings.clear();
        await endLinks();
        lastTest = null;
        problem = `${error.message} This Mac's own install ${current.install} and its tunnel ${current.tunnelHostname} are still at the router; the setup guide says how to delete them by hand.`;
        log.warn({ install: current.install }, 'review router disconnect found another install');
        return status();
      }
      left = `The router couldn't be told (${errorText(error)}), so the tunnel ${current.tunnelHostname} is still in its Cloudflare account; the setup guide says how to delete it by hand.`;
    }
    const failures = removeSecrets(SECRET_ACCOUNTS);
    settings.clear();
    // A link a racing Create stored before Disconnect began.
    await endLinks();
    lastTest = null;
    problem =
      [
        ...(left === null ? [] : [left]),
        ...failures.map((f) => `A Keychain item stayed: ${f}`),
      ].join(' ') || null;
    log.info({ install: current.install, left: left !== null }, 'this Mac left its review router');
    return status();
  }

  return {
    status,
    build,
    connectRefusal: () => stateRefusal() ?? (busy ? busyRefusal() : null),
    connect: (body, options) => oneAtATime(() => connect(body, options)),
    test: (freshWaitMs = PRESSED_TEST_WAIT_MS) => oneAtATime(() => test(freshWaitMs)),
    disconnect: () => oneAtATime(disconnect),
    disconnecting: () => disconnecting,
  };
}
