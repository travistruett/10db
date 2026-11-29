import {
  REVIEW_V,
  ReviewSessionId,
  ShellEnterRefusal,
  type ReviewLabel,
  type ShellEnterBody,
  type ShellState,
} from '@10db/contracts';
import { pbkdf2, sameBytes, sha256Hex } from './digests';
import { fromHex, randomBase32, randomToken } from './encoding';
import { isLive, linkNotes, linkRow, type LinkRow } from './install-store';
import { SESSION_TOKEN_SECONDS, mintSessionToken, type SessionClaims } from './session-token';

// The reviewer's calls on the install object: enter, state, the one-use ticket and a token's
// refresh. Each takes the session from a token whose HMAC the Worker has checked; this says whether the
// session still stands.

const TICKET_MS = 60_000;
const WRONG_PASSWORD_WAIT_MAX_SECONDS = 30;

/**
 * What a link's secret can add, so a leaked link can't grow the object without bound: past either cap
 * the least recently used row goes. Evicting rather than refusing keeps a reviewer who signs in again
 * from being locked out by their own old sessions.
 */
const REVIEWER_CAPS = { liveSessionsPerLink: 20, unspentTicketsPerSession: 8 } as const;

export type Standing<T> = { kind: 'ok'; value: T } | { kind: 'ended' } | { kind: 'signed_out' };

export type EnterResult =
  | { kind: 'entered'; token: string; ticket: string; state: ShellState }
  | { kind: 'ended' }
  | { kind: 'refused'; error: ShellEnterRefusal; retryAfter: number | null };

export interface Reviewer {
  sql: SqlStorage;
  sessionKey: string;
  now: number;
}

function stateOf(sql: SqlStorage, link: LinkRow, label: ReviewLabel): ShellState {
  return {
    v: REVIEW_V,
    generation: link.generation,
    names: { builder: link.builder, reviewer: link.reviewer },
    notes: linkNotes(sql, label),
    ended: link.ended_at !== null,
  };
}

async function tokenFor(
  at: Reviewer,
  link: LinkRow,
  label: ReviewLabel,
  session: ReviewSessionId,
): Promise<{ token: string; claims: SessionClaims }> {
  const claims: SessionClaims = {
    label,
    epoch: link.epoch,
    session,
    generation: link.generation,
    expiresAt: Math.min(
      Math.floor(at.now / 1000) + SESSION_TOKEN_SECONDS,
      Math.floor(link.expires_at / 1000),
    ),
  };
  return { token: await mintSessionToken(at.sessionKey, claims), claims };
}

async function mintTicket(at: Reviewer, label: ReviewLabel, session: string): Promise<string> {
  const ticket = randomToken();
  at.sql.exec(
    `DELETE FROM tickets WHERE session = ? AND hash NOT IN (
       SELECT hash FROM tickets WHERE session = ? AND expires_at > ? ORDER BY expires_at DESC LIMIT ?)`,
    session,
    session,
    at.now,
    REVIEWER_CAPS.unspentTicketsPerSession - 1,
  );
  at.sql.exec(
    'INSERT INTO tickets (hash, label, session, expires_at) VALUES (?, ?, ?, ?)',
    await sha256Hex(ticket),
    label,
    session,
    at.now + TICKET_MS,
  );
  return ticket;
}

/** The link and session behind a token's claims, when both still stand. */
export function standing(
  at: Reviewer,
  label: ReviewLabel,
  session: string,
  epoch: number | null,
): Standing<LinkRow> {
  const link = linkRow(at.sql, label);
  if (!isLive(link, at.now)) return { kind: 'ended' };
  const row = at.sql
    .exec<{ epoch: number }>(
      'SELECT epoch FROM sessions WHERE id = ? AND label = ?',
      session,
      label,
    )
    .toArray()[0];
  if (row?.epoch !== link.epoch || (epoch !== null && epoch !== link.epoch)) {
    return { kind: 'signed_out' };
  }
  at.sql.exec('UPDATE sessions SET last_seen_at = ? WHERE id = ?', at.now, session);
  return { kind: 'ok', value: link };
}

/**
 * The secret's hash is compared first, in constant time; only a right secret reaches PBKDF2, and only once
 * the link's wait after a wrong password has passed. The caller runs this one at a time per object.
 */
export async function enter(
  at: Reviewer,
  label: ReviewLabel,
  body: ShellEnterBody,
): Promise<EnterResult> {
  const link = linkRow(at.sql, label);
  if (!isLive(link, at.now)) return { kind: 'ended' };
  const given = fromHex(await sha256Hex(body.secret));
  const stored = fromHex(link.secret_hash);
  if (given === null || stored === null || !sameBytes(given, stored)) return { kind: 'ended' };
  if (link.password_hash !== null && link.password_salt !== null) {
    if (at.now < link.retry_at) {
      const retryAfter = Math.ceil((link.retry_at - at.now) / 1000);
      return { kind: 'refused', error: ShellEnterRefusal.WrongPassword, retryAfter };
    }
    if (body.password === undefined) {
      return { kind: 'refused', error: ShellEnterRefusal.PasswordRequired, retryAfter: null };
    }
    const salt = fromHex(link.password_salt);
    const want = fromHex(link.password_hash);
    const got = salt === null ? null : await pbkdf2(body.password, salt);
    if (got === null || want === null || !sameBytes(got, want)) {
      const count = link.wrong_count + 1;
      const wait = Math.min(WRONG_PASSWORD_WAIT_MAX_SECONDS, 2 ** (count - 1));
      at.sql.exec(
        'UPDATE links SET wrong_count = ?, retry_at = ? WHERE label = ?',
        count,
        at.now + wait * 1000,
        label,
      );
      return { kind: 'refused', error: ShellEnterRefusal.WrongPassword, retryAfter: wait };
    }
    at.sql.exec('UPDATE links SET wrong_count = 0, retry_at = 0 WHERE label = ?', label);
  }
  const session = ReviewSessionId.parse(randomBase32(16));
  at.sql.exec(
    `DELETE FROM sessions WHERE label = ? AND id NOT IN (
       SELECT id FROM sessions WHERE label = ? ORDER BY last_seen_at DESC, started_at DESC LIMIT ?)`,
    label,
    label,
    REVIEWER_CAPS.liveSessionsPerLink - 1,
  );
  at.sql.exec(
    'DELETE FROM tickets WHERE label = ? AND session NOT IN (SELECT id FROM sessions WHERE label = ?)',
    label,
    label,
  );
  at.sql.exec(
    'INSERT INTO sessions (id, label, epoch, started_at, last_seen_at) VALUES (?, ?, ?, ?, ?)',
    session,
    label,
    link.epoch,
    at.now,
    at.now,
  );
  const { token } = await tokenFor(at, link, label, session);
  const ticket = await mintTicket(at, label, session);
  return { kind: 'entered', token, ticket, state: stateOf(at.sql, link, label) };
}

export function state(at: Reviewer, claims: SessionClaims): Standing<ShellState> {
  const found = standing(at, claims.label, claims.session, claims.epoch);
  if (found.kind !== 'ok') return found;
  return { kind: 'ok', value: stateOf(at.sql, found.value, claims.label) };
}

export async function ticket(at: Reviewer, claims: SessionClaims): Promise<Standing<string>> {
  const found = standing(at, claims.label, claims.session, claims.epoch);
  if (found.kind !== 'ok') return found;
  return { kind: 'ok', value: await mintTicket(at, claims.label, claims.session) };
}

/** Spends a one-use ticket: a token for the link's live generation, so `open` reaches the newest version. */
export async function spendTicket(
  at: Reviewer,
  label: ReviewLabel,
  given: string,
): Promise<{ token: string; claims: SessionClaims } | null> {
  const hash = await sha256Hex(given);
  const row = at.sql
    .exec<{ session: string; expires_at: number }>(
      'SELECT session, expires_at FROM tickets WHERE hash = ? AND label = ?',
      hash,
      label,
    )
    .toArray()[0];
  at.sql.exec('DELETE FROM tickets WHERE hash = ? OR expires_at <= ?', hash, at.now);
  if (row === undefined || row.expires_at <= at.now) return null;
  const found = standing(at, label, row.session, null);
  if (found.kind !== 'ok') return null;
  return tokenFor(at, found.value, label, ReviewSessionId.parse(row.session));
}

/** A new token for an expired one whose session still stands, at the link's live generation. */
export async function refresh(
  at: Reviewer,
  claims: SessionClaims,
): Promise<{ token: string; claims: SessionClaims } | null> {
  const found = standing(at, claims.label, claims.session, claims.epoch);
  if (found.kind !== 'ok') return null;
  return tokenFor(at, found.value, claims.label, claims.session);
}
