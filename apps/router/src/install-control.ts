import {
  REVIEW_V,
  ReviewInstallId,
  type CreateLinkBody,
  type MailAckBody,
  type PutLinkBody,
  type PutNoteStatusBody,
  type ReviewLabel,
  type ReviewNoteId,
  type RouterCheckAnswer,
} from '@10db/contracts';
import { CloudflareApiError, deleteInstallTunnel, probeToken } from './cloudflare-api';
import { pbkdf2 } from './digests';
import { randomBytes } from './encoding';
import { shellHost, type RouterConfig } from './env';
import { dropSessions, endLink, linkRow, type InstallRow } from './install-store';
import { answer, NO_CONTENT, NOT_FOUND, type ControlAnswer } from './control-answer';
import { ack, mail, noteStatus } from './install-mail';
import { mintLabel } from './label';

// The Mac's calls on its install object, after the object has checked the control token's hash. Each
// answers a status and a body already encoded as JSON (null for 204), which crosses the RPC as text.

export type ControlCall =
  | { kind: 'putDoorKey'; key: string }
  | { kind: 'deleteInstall' }
  | { kind: 'check'; password: boolean; label: ReviewLabel | null }
  | { kind: 'createLink'; body: CreateLinkBody }
  | { kind: 'putLink'; label: ReviewLabel; body: PutLinkBody }
  | { kind: 'mail' }
  | { kind: 'ack'; body: MailAckBody }
  | { kind: 'noteStatus'; id: ReviewNoteId; body: PutNoteStatusBody };

export interface Controller {
  sql: SqlStorage;
  config: RouterConfig;
  install: InstallRow;
  now: number;
  /** Deletes every row and the alarm: the install is gone. */
  wipe(): Promise<void>;
}

async function check(
  at: Controller,
  password: boolean,
  label: ReviewLabel | null,
): Promise<ControlAnswer> {
  const link = label === null ? null : linkRow(at.sql, label);
  if (label !== null && link === null) return NOT_FOUND;
  // One hash at a link's count first, so a CPU limit shows to the caller as Cloudflare's error 1102.
  if (password) await pbkdf2('10db router check', randomBytes(16));
  const token = await probeToken(at.config);
  // The door's half is the Worker's to fill (`withHello`): this object can't reach the tunnel.
  const checked: RouterCheckAnswer = {
    v: REVIEW_V,
    ok: false,
    status: null,
    routerTime: Math.floor(Date.now() / 1000),
    doorTime: null,
    token,
  };
  const doorKey = at.install.door_key;
  return {
    ...answer(200, checked),
    hello:
      doorKey === null
        ? null
        : {
            doorKey,
            link:
              label === null || link === null
                ? null
                : { label, epoch: link.epoch, generation: link.generation },
          },
  };
}

async function createLink(at: Controller, body: CreateLinkBody): Promise<ControlAnswer> {
  const label = await mintLabel(at.config.labelKey, ReviewInstallId.parse(at.install.id));
  at.sql.exec(
    `INSERT INTO links (label, secret_hash, password_hash, password_salt, expires_at, generation, epoch,
       builder, reviewer) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)`,
    label,
    body.secretHash,
    body.password?.hash ?? null,
    body.password?.salt ?? null,
    Date.parse(body.expiresAt),
    body.names.builder,
    body.names.reviewer,
  );
  return answer(200, { v: REVIEW_V, label, hostname: shellHost(at.config, label) });
}

function putLink(at: Controller, label: ReviewLabel, body: PutLinkBody): ControlAnswer {
  const link = linkRow(at.sql, label);
  if (link === null) return NOT_FOUND;
  at.sql.exec(
    `UPDATE links SET generation = ?, epoch = ?, secret_hash = ?, expires_at = ? WHERE label = ?`,
    body.generation ?? link.generation,
    body.epoch ?? link.epoch,
    body.secretHash ?? link.secret_hash,
    body.expiresAt === undefined ? link.expires_at : Date.parse(body.expiresAt),
    label,
  );
  // A new epoch refuses every older token at once; a new secret alone keeps the sessions it let in.
  if (body.epoch !== undefined && body.epoch !== link.epoch) dropSessions(at.sql, label);
  if (body.ended === true) endLink(at.sql, label, at.now);
  return NO_CONTENT;
}

async function deleteInstall(at: Controller): Promise<ControlAnswer> {
  try {
    await deleteInstallTunnel(at.config, {
      tunnelId: at.install.tunnel_id,
      dnsRecordId: at.install.dns_record_id,
    });
  } catch (error) {
    if (!(error instanceof CloudflareApiError)) throw error;
    return answer(502, { v: REVIEW_V, error: 'cloudflare', message: error.message });
  }
  await at.wipe();
  return NO_CONTENT;
}

export async function control(at: Controller, call: ControlCall): Promise<ControlAnswer> {
  switch (call.kind) {
    case 'putDoorKey':
      at.sql.exec('UPDATE install SET door_key = ?', call.key);
      return NO_CONTENT;
    case 'deleteInstall':
      return deleteInstall(at);
    case 'check':
      return check(at, call.password, call.label);
    case 'createLink':
      return createLink(at, call.body);
    case 'putLink':
      return putLink(at, call.label, call.body);
    case 'mail':
      return mail(at.sql);
    case 'ack':
      return ack(at.sql, call.body);
    case 'noteStatus':
      return noteStatus(at.sql, call.id, call.body);
  }
}
