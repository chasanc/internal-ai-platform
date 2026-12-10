import pg from "pg";

export type AuthRow = { passwordHash: string; sessionSecret: string; sessionVersion: number; mustChange: boolean };

export interface AuthStore {
  get(): Promise<AuthRow | null>;
  /** Replaces the hash, clears `mustChange` and bumps the session version, which ends every open session. */
  setPassword(hash: string): Promise<void>;
}

export function pgStore(pool: pg.Pool): AuthStore {
  return {
    async get() {
      const { rows } = await pool.query(
        "select password_hash, session_secret, session_version, must_change from dashboard.auth where id = 1",
      );
      const r = rows[0];
      return (
        r && {
          passwordHash: r.password_hash,
          sessionSecret: r.session_secret,
          sessionVersion: r.session_version,
          mustChange: r.must_change,
        }
      );
    },
    async setPassword(hash) {
      const { rowCount } = await pool.query(
        "update dashboard.auth set password_hash = $1, must_change = false, session_version = session_version + 1, updated_at = now() where id = 1",
        [hash],
      );
      if (!rowCount) throw new Error("dashboard is not initialised: run the init command first");
    },
  };
}

export function connect(url = process.env.DASHBOARD_DATABASE_URL): pg.Pool {
  if (!url) throw new Error("DASHBOARD_DATABASE_URL is not set");
  return new pg.Pool({ connectionString: url, max: 3, connectionTimeoutMillis: 5000 });
}

// One pool per process, kept on globalThis so dev reloads do not open a new one each time.
const g = globalThis as { __dashboardStore?: AuthStore };
export const getStore = (): AuthStore => (g.__dashboardStore ??= pgStore(connect()));
