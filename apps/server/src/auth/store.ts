/**
 * Sign-in sessions and the provider credentials connected to them, in SQLite.
 *
 * - Session ids live only in the browser's httpOnly cookie; the database keeps their SHA-256.
 * - Provider keys and tokens are encrypted with AES-256-GCM before they are written.
 */
import { DatabaseSync } from 'node:sqlite';
import type { ProviderId } from '@openharness/core';
import { decrypt, encrypt, randomToken, sha256 } from './crypto';

/** Sessions end after 30 days without use. */
export const SESSION_IDLE_MS = 30 * 24 * 60 * 60 * 1000;

const SCHEMA = `
  create table if not exists auth_sessions (
    id_hash text primary key,
    created_at integer not null,
    last_seen_at integer not null
  );
  create table if not exists auth_credentials (
    session_hash text not null references auth_sessions(id_hash) on delete cascade,
    provider text not null,
    secret text not null,
    refresh text,
    expires_at integer,
    account_json text,
    created_at integer not null,
    primary key (session_hash, provider)
  );
`;

/** Who the credential belongs to, as far as the provider tells us. */
export type Account = { id?: string; name?: string; avatarUrl?: string };

export type Credential = {
  provider: ProviderId;
  /** The API key or access token. */
  secret: string;
  refresh?: string;
  /** Epoch ms when `secret` expires, if it does. */
  expiresAt?: number;
  account: Account;
  createdAt: number;
};

type Row = Record<string, unknown>;
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : undefined);

export function openAuthStore(path: string, key: Buffer, now: () => number = Date.now) {
  const db = new DatabaseSync(path);
  db.exec('pragma foreign_keys = on;');
  if (path !== ':memory:') db.exec('pragma journal_mode = wal;');
  db.exec(SCHEMA);

  const pruneSessions = () => db.prepare('delete from auth_sessions where last_seen_at < ?').run(now() - SESSION_IDLE_MS);
  pruneSessions();

  const toCredential = (row: Row): Credential | undefined => {
    try {
      return {
        provider: row.provider as ProviderId,
        secret: decrypt(key, String(row.secret)),
        refresh: typeof row.refresh === 'string' ? decrypt(key, row.refresh) : undefined,
        expiresAt: num(row.expires_at),
        account: typeof row.account_json === 'string' ? (JSON.parse(row.account_json) as Account) : {},
        createdAt: num(row.created_at) ?? 0,
      };
    } catch {
      // Encrypted with a different key (OPENHARNESS_SECRET changed): treat it as gone.
      return undefined;
    }
  };

  return {
    /** Creates a session and returns its id, to put in the cookie. */
    createSession(): string {
      const id = randomToken();
      db.prepare('insert into auth_sessions (id_hash, created_at, last_seen_at) values (?, ?, ?)').run(sha256(id), now(), now());
      return id;
    },

    /** Returns the session's hash if the id is valid and still active, and marks it used. */
    findSession(id: string | undefined): string | undefined {
      if (!id || id.length > 200) return undefined;
      const hash = sha256(id);
      const row = db.prepare('select last_seen_at from auth_sessions where id_hash = ?').get(hash) as Row | undefined;
      if (!row) return undefined;
      if ((num(row.last_seen_at) ?? 0) < now() - SESSION_IDLE_MS) {
        db.prepare('delete from auth_sessions where id_hash = ?').run(hash);
        return undefined;
      }
      db.prepare('update auth_sessions set last_seen_at = ? where id_hash = ?').run(now(), hash);
      return hash;
    },

    deleteSession(hash: string): void {
      db.prepare('delete from auth_sessions where id_hash = ?').run(hash);
    },

    saveCredential(sessionHash: string, c: Omit<Credential, 'createdAt'>): void {
      db.prepare(`
        insert into auth_credentials (session_hash, provider, secret, refresh, expires_at, account_json, created_at)
        values (?, ?, ?, ?, ?, ?, ?)
        on conflict(session_hash, provider) do update set
          secret = excluded.secret, refresh = excluded.refresh, expires_at = excluded.expires_at,
          account_json = excluded.account_json, created_at = excluded.created_at`).run(
        sessionHash,
        c.provider,
        encrypt(key, c.secret),
        c.refresh ? encrypt(key, c.refresh) : null,
        c.expiresAt ?? null,
        JSON.stringify(c.account),
        now(),
      );
    },

    getCredential(sessionHash: string, provider: ProviderId): Credential | undefined {
      const row = db
        .prepare('select * from auth_credentials where session_hash = ? and provider = ?')
        .get(sessionHash, provider) as Row | undefined;
      return row ? toCredential(row) : undefined;
    },

    deleteCredential(sessionHash: string, provider: ProviderId): boolean {
      return (
        Number(db.prepare('delete from auth_credentials where session_hash = ? and provider = ?').run(sessionHash, provider).changes) > 0
      );
    },

    close(): void {
      db.close();
    },
  };
}

export type AuthStore = ReturnType<typeof openAuthStore>;
