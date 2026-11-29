import { DurableObject } from 'cloudflare:workers';
import {
  REVIEW_V,
  ReviewInstallId,
  type ReviewLabel,
  type ReviewSend,
  type ShellEnterBody,
  type ShellState,
} from '@10db/contracts';
import { sameBytes } from './digests';
import { doorMailHint } from './door-request';
import { fromHex } from './encoding';
import { readConfig, type Env, type RouterConfig } from './env';
import { answer, type ControlAnswer } from './control-answer';
import { control, type ControlCall } from './install-control';
import { nextAlarm, sweep } from './install-retention';
import {
  enter,
  refresh,
  spendTicket,
  state,
  ticket,
  type EnterResult,
  type Reviewer,
  type Standing,
} from './install-reviewer';
import { takeSend, type SendResult } from './install-send';
import { SCHEMA, installRow } from './install-store';
import type { SessionClaims } from './session-token';

export class RouterConfigError extends Error {
  override readonly name = 'RouterConfigError';
  constructor() {
    super("The router's bindings are missing or malformed.");
  }
}

/**
 * One install's links, sessions and notes, named by the install id. The Worker reaches it only after a
 * request's label tag (or control token tag) is right. It is asked only to enter, refresh a token, take a
 * Send, answer state, mint and spend a ticket, and serve the Mac's control calls.
 */
export class Install extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    for (const statement of SCHEMA) ctx.storage.sql.exec(statement);
  }

  private config(): RouterConfig {
    const config = readConfig(this.env);
    if (config === null) throw new RouterConfigError();
    return config;
  }

  private reviewer(): Reviewer {
    return { sql: this.ctx.storage.sql, sessionKey: this.config().sessionKey, now: Date.now() };
  }

  private async schedule(): Promise<void> {
    const next = nextAlarm(this.ctx.storage.sql);
    if (next === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 1_000));
  }

  /** Records a new install; false when the id is already taken. */
  create(input: {
    install: ReviewInstallId;
    tokenHash: string;
    tunnelId: string;
    dnsRecordId: string;
    hostname: string;
  }): boolean {
    const sql = this.ctx.storage.sql;
    if (installRow(sql) !== null) return false;
    sql.exec(
      `INSERT INTO install (id, token_hash, door_key, tunnel_id, dns_record_id, hostname)
       VALUES (?, ?, NULL, ?, ?, ?)`,
      input.install,
      input.tokenHash,
      input.tunnelId,
      input.dnsRecordId,
      input.hostname,
    );
    return true;
  }

  /** A control call, once the token's SHA-256 matches the install's in constant time. */
  async control(tokenHash: string, call: ControlCall): Promise<ControlAnswer> {
    const sql = this.ctx.storage.sql;
    const install = installRow(sql);
    const given = fromHex(tokenHash);
    const stored = install === null ? null : fromHex(install.token_hash);
    if (install === null || given === null || stored === null || !sameBytes(given, stored)) {
      return answer(401, { v: REVIEW_V, error: 'unauthorized' });
    }
    const result = await control(
      {
        sql,
        config: this.config(),
        install,
        now: Date.now(),
        wipe: async () => {
          await this.ctx.storage.deleteAlarm();
          await this.ctx.storage.deleteAll();
          // The instance outlives the wipe, so its tables are made again for the next call.
          for (const statement of SCHEMA) this.ctx.storage.sql.exec(statement);
        },
      },
      call,
    );
    if (call.kind !== 'deleteInstall') await this.schedule();
    return result;
  }

  /** One at a time per object, so a wrong password's wait can't be raced past. */
  async enter(label: ReviewLabel, body: ShellEnterBody): Promise<EnterResult> {
    return this.ctx.blockConcurrencyWhile(() => enter(this.reviewer(), label, body));
  }

  state(claims: SessionClaims): Standing<ShellState> {
    return state(this.reviewer(), claims);
  }

  async ticket(claims: SessionClaims): Promise<Standing<string>> {
    return ticket(this.reviewer(), claims);
  }

  async spendTicket(label: ReviewLabel, given: string) {
    return spendTicket(this.reviewer(), label, given);
  }

  async refresh(claims: SessionClaims) {
    return refresh(this.reviewer(), claims);
  }

  /** Stores the Send, then hints the Mac in the background: the answer never waits on the hint. */
  send(claims: SessionClaims, body: ReviewSend): SendResult {
    const result = takeSend(this.reviewer(), claims, body);
    const install = installRow(this.ctx.storage.sql);
    if (result.kind === 'ok' && install !== null && install.door_key !== null) {
      this.ctx.waitUntil(
        doorMailHint({
          domain: this.config().domain,
          install: ReviewInstallId.parse(install.id),
          doorKey: install.door_key,
        }),
      );
    }
    return result;
  }

  /** The key the Worker signs the app's requests with; null until the Mac has set one. */
  doorKey(): string | null {
    return installRow(this.ctx.storage.sql)?.door_key ?? null;
  }

  override async alarm(): Promise<void> {
    sweep(this.ctx.storage.sql, Date.now());
    await this.schedule();
  }
}
